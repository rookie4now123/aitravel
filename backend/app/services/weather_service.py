from __future__ import annotations

from datetime import date, datetime, timezone
import logging
from typing import Any

import httpx
from app.core.i18n import resolve_language, translate_weather_code
from app.core.config import (
    GOOGLE_MAPS_API_KEY,
    GOOGLE_MAPS_TIMEOUT_SECONDS,
    GOOGLE_WEATHER_BASE_URL,
    OPEN_METEO_FORECAST_URL,
    OPEN_METEO_GEOCODING_URL,
    REDIS_WEATHER_TTL_SECONDS,
)
from app.schemas.trip import Itinerary, SpotItem, WeatherAlertType
from app.services.cache_service import get_cached_json, set_cached_json
from app.services.map_service import geocode_address


logger = logging.getLogger(__name__)

OUTDOOR_KEYWORD_REASONS: tuple[tuple[str, str], ...] = (
    ("street market", "outdoor_market"),
    ("walking tour", "walking_tour"),
    ("botanical", "outdoor_park"),
    ("viewpoint", "viewpoint"),
    ("overlook", "viewpoint"),
    ("punkt widokowy", "viewpoint"),
    ("miradouro", "viewpoint"),
    ("mirador", "viewpoint"),
    ("aussichtspunkt", "viewpoint"),
    ("belvédère", "viewpoint"),
    ("展望台", "viewpoint"),
    ("beach", "beach"),
    ("plaża", "beach"),
    ("playa", "beach"),
    ("praia", "beach"),
    ("strand", "beach"),
    ("plage", "beach"),
    ("ビーチ", "beach"),
    ("garden", "outdoor_park"),
    ("ogród", "outdoor_park"),
    ("jardin", "outdoor_park"),
    ("庭園", "outdoor_park"),
    ("park", "outdoor_park"),
    ("parque", "outdoor_park"),
    ("公園", "outdoor_park"),
    ("trail", "outdoor_activity"),
    ("hike", "outdoor_activity"),
    ("plaza", "outdoor_activity"),
    ("square", "outdoor_activity"),
    ("zoo", "outdoor_activity"),
    ("promenade", "outdoor_activity"),
    ("waterfront", "outdoor_activity"),
    ("pier", "outdoor_activity"),
    ("island", "outdoor_activity"),
    ("boat", "outdoor_activity"),
    ("ferry", "outdoor_activity"),
    ("outdoor", "outdoor_activity"),
)

INDOOR_OVERRIDE_KEYWORDS: set[str] = {
    "museum",
    "gallery",
    "mall",
    "aquarium",
    "cathedral",
    "church",
    "palace",
    "theater",
    "theatre",
    "cafe",
    "café",
    "restaurant",
    "indoor",
    "covered market",
    "library",
    "opera",
    "basilica",
    "muzeum",
    "galeria",
    "museo",
    "galería",
    "museu",
    "musée",
    "galerie",
    "博物館",
    "美術館",
    "水族館",
    "カフェ",
}

STORM_WEATHER_CODES: set[int] = {95, 96, 99}

WMO_WEATHER_CODES: dict[int, str] = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    56: "Light freezing drizzle",
57: "Dense freezing drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Light freezing rain",
67: "Heavy freezing rain",
    71: "Slight snow fall",
    73: "Moderate snow fall",
    75: "Heavy snow fall",
    77: "Snow grains",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    85: "Slight snow showers",
86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm with slight hail",
    99: "Thunderstorm with heavy hail",
}


def _build_client() -> httpx.Client:
    return httpx.Client(timeout=GOOGLE_MAPS_TIMEOUT_SECONDS)


def _normalize_cache_text(value: str | None) -> str:
    """Standardize text used in cache keys."""
    if value is None:
        return ""
    return value.strip().lower()


def _weekday_name(date_str: str | None) -> str | None:
    if not date_str:
        return None
    try:
        return date.fromisoformat(date_str).strftime("%A")
    except ValueError:
        return None


def _degrees_to_cardinal(degrees: float | int | None) -> str | None:
    if degrees is None:
        return None
    directions = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
    idx = round(float(degrees) / 45) % 8
    return directions[idx]


def _fetch_google_weather(city: str, latitude: float, longitude: float, province: str | None) -> dict[str, Any]:
    """Fetch daily forecast from Google Maps Platform Weather API."""
    base_url = GOOGLE_WEATHER_BASE_URL.rstrip("/")
    with _build_client() as client:
        response = client.get(
            f"{base_url}/forecast/days:lookup",
            params={
                "key": GOOGLE_MAPS_API_KEY,
                "location.latitude": latitude,
                "location.longitude": longitude,
                "days": 7,
            },
        )
        response.raise_for_status()
        payload = response.json()

    forecast_days = payload.get("forecastDays", [])
    if not forecast_days:
        raise RuntimeError("Google Weather API returned no forecast days.")

    days: list[dict[str, Any]] = []
    for item in forecast_days:
        display_date = item.get("displayDate") or {}
        if all(k in display_date for k in ("year", "month", "day")):
            date_str = f"{display_date['year']:04d}-{display_date['month']:02d}-{display_date['day']:02d}"
        else:
            date_str = None

        daytime = item.get("daytimeForecast") or {}
        nighttime = item.get("nighttimeForecast") or {}

        day_cond = (daytime.get("weatherCondition") or {}).get("description") or {}
        night_cond = (nighttime.get("weatherCondition") or {}).get("description") or {}

        max_temp = (item.get("maxTemperature") or {}).get("degrees")
        min_temp = (item.get("minTemperature") or {}).get("degrees")

        day_wind_cardinal = ((daytime.get("wind") or {}).get("direction") or {}).get("cardinal")
        night_wind_cardinal = ((nighttime.get("wind") or {}).get("direction") or {}).get("cardinal")

        day_precip = ((daytime.get("precipitation") or {}).get("probability") or {}).get("percent")
        night_precip = ((nighttime.get("precipitation") or {}).get("probability") or {}).get("percent")
        precip_candidates = [int(round(float(p))) for p in (day_precip, night_precip) if p is not None]
        precip_prob = max(precip_candidates) if precip_candidates else None

        days.append(
            {
                "date": date_str,
                "week": _weekday_name(date_str),
                "day_weather": day_cond.get("text") if isinstance(day_cond, dict) else day_cond,
                "night_weather": night_cond.get("text") if isinstance(night_cond, dict) else night_cond,
                "day_temp": str(round(max_temp)) if max_temp is not None else None,
                "night_temp": str(round(min_temp)) if min_temp is not None else None,
                "day_wind": day_wind_cardinal,
                "night_wind": night_wind_cardinal,
                "precip_prob": precip_prob,
                "temp_max": round(float(max_temp), 1) if max_temp is not None else None,
                "temp_min": round(float(min_temp), 1) if min_temp is not None else None,
            }
        )

    return {
        "city": city,
        "province": province,
        "adcode": None,
        "report_time": datetime.now(timezone.utc).isoformat(),
        "days": days,
    }


def _fetch_open_meteo_weather(city: str) -> dict[str, Any]:
    """Fallback free global forecast via Open-Meteo (no API key required)."""
    with _build_client() as client:
        geo_resp = client.get(
            OPEN_METEO_GEOCODING_URL,
            params={"name": city, "count": 1, "language": "en", "format": "json"},
        )
        geo_resp.raise_for_status()
        geo_data = geo_resp.json()

        results = geo_data.get("results") or []
        if not results:
            raise RuntimeError(f"Could not resolve coordinates for city: {city}")

        place = results[0]
        latitude = place["latitude"]
        longitude = place["longitude"]

        weather_resp = client.get(
            OPEN_METEO_FORECAST_URL,
            params={
                "latitude": latitude,
                "longitude": longitude,
                "daily": "weather_code,temperature_2m_max,temperature_2m_min,wind_direction_10m_dominant,precipitation_probability_max",
                "timezone": "auto",
                "forecast_days": 7,
            },
        )
        weather_resp.raise_for_status()
        weather_data = weather_resp.json()

    daily = weather_data.get("daily") or {}
    dates = daily.get("time") or []
    codes = daily.get("weather_code") or []
    t_max = daily.get("temperature_2m_max") or []
    t_min = daily.get("temperature_2m_min") or []
    wind_dirs = daily.get("wind_direction_10m_dominant") or []
    precip_probs = daily.get("precipitation_probability_max") or []

    days: list[dict[str, Any]] = []
    for i, date_str in enumerate(dates):
        code = codes[i] if i < len(codes) else None
        description = WMO_WEATHER_CODES.get(code, "Unknown") if code is not None else None
        wind_cardinal = _degrees_to_cardinal(wind_dirs[i]) if i < len(wind_dirs) else None
        raw_precip = precip_probs[i] if i < len(precip_probs) else None
        raw_max = t_max[i] if i < len(t_max) else None
        raw_min = t_min[i] if i < len(t_min) else None

        days.append(
            {
                "date": date_str,
                "week": _weekday_name(date_str),
                "weather_code": int(code) if code is not None else None,
                "day_weather": description,
                "night_weather": description,
                "day_temp": str(round(raw_max)) if raw_max is not None else None,
                "night_temp": str(round(raw_min)) if raw_min is not None else None,
                "day_wind": wind_cardinal,
                "night_wind": wind_cardinal,
                "precip_prob": int(round(float(raw_precip))) if raw_precip is not None else None,
                "temp_max": round(float(raw_max), 1) if raw_max is not None else None,
                "temp_min": round(float(raw_min), 1) if raw_min is not None else None,
            }
        )

    return {
        "city": place.get("name") or city,
        "province": place.get("admin1") or place.get("country"),
        "adcode": None,
        "report_time": datetime.now(timezone.utc).isoformat(),
        "days": days,
    }

def _localize_weather_payload(payload: dict[str, Any], lang: str) -> dict[str, Any]:
    resolved = resolve_language(lang)
    localized = {**payload, "days": []}
    for day in payload.get("days", []):
        item = dict(day)
        code = item.get("weather_code")
        if code is not None:
            translated = translate_weather_code(int(code), resolved)
            if translated:
                item["day_weather"] = translated
                item["night_weather"] = translated
        localized["days"].append(item)
    return localized

def get_weather_forecast(city: str, lang: str = "en") -> dict[str, Any]:
    """Get weather forecast for `city`; shares one Redis cache across all 7 languages."""
    cache_key = f"weather:forecast:{_normalize_cache_text(city)}"
    cached_value = get_cached_json(cache_key)
    if cached_value is not None:
        logger.info("weather cache hit: city=%s", city)
        return _localize_weather_payload(cached_value, lang)
    logger.info("weather cache miss: city=%s", city)

    result: dict[str, Any] | None = None
    if GOOGLE_MAPS_API_KEY:
        try:
            geocode = geocode_address(city, city=city)
            if geocode and geocode.get("latitude") is not None and geocode.get("longitude") is not None:
                result = _fetch_google_weather(
                    city=geocode.get("city") or city,
                    latitude=geocode["latitude"],
                    longitude=geocode["longitude"],
                    province=geocode.get("province") or geocode.get("country"),
                )
        except Exception as exc:
            logger.warning("Google Weather lookup failed for '%s', falling back to Open-Meteo: %s", city, exc)

    if result is None:
        result = _fetch_open_meteo_weather(city)

    set_cached_json(cache_key, result, expire_seconds=REDIS_WEATHER_TTL_SECONDS)
    return _localize_weather_payload(result, lang)


def _read_field(obj: Any, key: str, default: Any = None) -> Any:
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def classify_outdoor_stop(stop: SpotItem | dict[str, Any]) -> str | None:
    kind = _read_field(stop, "kind")
    if kind is not None and str(kind).strip().lower() != "sightseeing":
        return None

    text = " ".join(
        str(_read_field(stop, field, "") or "")
        for field in ("name", "category", "type", "description")
    ).lower()

    if any(keyword in text for keyword in INDOOR_OVERRIDE_KEYWORDS):
        return None

    for keyword, reason in OUTDOOR_KEYWORD_REASONS:
        if keyword in text:
            return reason
    return None


def is_primarily_outdoor(stop: SpotItem | dict[str, Any]) -> bool:
    return classify_outdoor_stop(stop) is not None


def _parse_numeric_temp(numeric_val: Any, string_val: Any) -> float | None:
    if numeric_val is not None:
        try:
            return float(numeric_val)
        except (TypeError, ValueError):
            pass
    if string_val in (None, ""):
        return None
    try:
        return float(str(string_val).replace("°", "").strip())
    except (TypeError, ValueError):
        return None


def evaluate_day_weather_alert(
    weather_day: dict[str, Any],
) -> tuple[WeatherAlertType | None, int | None, float | None, float | None, str]:
    raw_precip = weather_day.get("precip_prob")
    precip_prob: int | None = None
    if raw_precip is not None:
        try:
            precip_prob = int(round(float(raw_precip)))
        except (TypeError, ValueError):
            precip_prob = None

    temp_max = _parse_numeric_temp(weather_day.get("temp_max"), weather_day.get("day_temp"))
    temp_min = _parse_numeric_temp(weather_day.get("temp_min"), weather_day.get("night_temp"))
    raw_code = weather_day.get("weather_code")
    day_weather = str(weather_day.get("day_weather") or "").strip()

    alert_type: WeatherAlertType | None = None
    if (raw_code is not None and int(raw_code) in STORM_WEATHER_CODES) or any(
        token in day_weather.lower() for token in ("thunder", "storm")
    ):
        alert_type = "storm"
    elif precip_prob is not None and precip_prob > 50:
        alert_type = "rain"
    elif temp_max is not None and temp_max >= 36.0:
        alert_type = "extreme_heat"
    elif temp_min is not None and temp_min <= 0.0:
        alert_type = "extreme_cold"

    if day_weather:
        summary = day_weather
    elif alert_type == "rain" and precip_prob is not None:
        summary = f"Rain expected ({precip_prob}%)"
    elif alert_type == "extreme_heat" and temp_max is not None:
        summary = f"Extreme heat ({round(temp_max)}°C)"
    elif alert_type == "extreme_cold" and temp_min is not None:
        summary = f"Freezing temperatures ({round(temp_min)}°C)"
    elif alert_type == "storm":
        summary = "Storm expected"
    else:
        summary = ""

    return alert_type, precip_prob, temp_max, temp_min, summary


def _extract_forecast_by_date(
    forecast_source: list[dict[str, Any]] | dict[str, Any],
    city: str,
) -> dict[str, dict[str, Any]]:
    if isinstance(forecast_source, list):
        days = forecast_source
    else:
        target_city = city.strip().lower()
        days = []
        for key, value in forecast_source.items():
            if key.strip().lower() == target_city:
                days = value.get("days", []) if isinstance(value, dict) else getattr(value, "days", [])
                break
    by_date: dict[str, dict[str, Any]] = {}
    for entry in days:
        item = entry if isinstance(entry, dict) else entry.model_dump()
        raw_date = str(item.get("date") or "")[:10]
        if raw_date:
            by_date[raw_date] = item
    return by_date


def detect_weather_conflicts(
    trip: Itinerary | dict[str, Any],
    forecast_source: list[dict[str, Any]] | dict[str, Any],
) -> list[dict[str, Any]]:
    days = _read_field(trip, "days", []) or []
    destination = str(_read_field(trip, "destination", "") or "").split("→")[0].strip()
    conflicts: list[dict[str, Any]] = []

    for pos, day in enumerate(days):
        raw_date = _read_field(day, "date")
        date_key = str(raw_date or "")[:10]
        if not date_key:
            continue

        day_city = str(_read_field(day, "city") or destination).strip()
        forecast_by_date = _extract_forecast_by_date(forecast_source, day_city)
        wx = forecast_by_date.get(date_key)
        if not wx:
            continue

        alert_type, precip_prob, temp_max, temp_min, summary = evaluate_day_weather_alert(wx)
        if alert_type is None:
            continue

        raw_stops = _read_field(day, "spots")
        if raw_stops is None:
            raw_stops = _read_field(day, "activities", []) or []

        affected: list[dict[str, Any]] = []
        for stop_idx, stop in enumerate(raw_stops):
            reason = classify_outdoor_stop(stop)
            if reason is None:
                continue
            stop_name = str(_read_field(stop, "name") or _read_field(stop, "title") or f"Stop {stop_idx + 1}")
            affected.append(
                {
                    "stop_index": stop_idx,
                    "name": stop_name,
                    "reason": reason,
                }
            )

        if not affected:
            continue

        raw_day_index = _read_field(day, "day_index")
        day_index = int(raw_day_index) if raw_day_index is not None else pos + 1
        conflicts.append(
            {
                "day_index": day_index,
                "date": date_key,
                "city": day_city or None,
                "alert_type": alert_type,
                "precip_prob": precip_prob,
                "temp_max": temp_max,
                "temp_min": temp_min,
                "summary": summary,
                "affected_stops": affected,
            }
        )

    return conflicts