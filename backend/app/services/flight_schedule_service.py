from __future__ import annotations

from datetime import datetime
import logging
import threading
import time
from typing import Any

import httpx

from app.core.config import (
    FLIGHT_LOCAL_CACHE_ENABLED,
    REDIS_FLIGHT_TTL_SECONDS,
    SERPAPI_API_KEY,
    SERPAPI_BASE_URL,
    SERPAPI_TIMEOUT_SECONDS,
)
from app.services.airport_lookup_service import resolve_local_location_id
from app.services.cache_service import get_cached_json, set_cached_json

logger = logging.getLogger(__name__)

_LOCAL_CACHE_MAX_ENTRIES = 512
_local_cache_lock = threading.Lock()
_local_cache: dict[str, tuple[float, dict[str, Any]]] = {}


def clear_local_flight_cache() -> None:
    """Reset the bounded in-process flight cache (intended for tests)."""
    with _local_cache_lock:
        _local_cache.clear()


def _read_cache(key: str) -> dict[str, Any] | None:
    cached = get_cached_json(key)
    if isinstance(cached, dict):
        return cached
    if not FLIGHT_LOCAL_CACHE_ENABLED:
        return None
    now = time.monotonic()
    with _local_cache_lock:
        entry = _local_cache.get(key)
        if entry is None:
            return None
        expires_at, payload = entry
        if expires_at <= now:
            _local_cache.pop(key, None)
            return None
        return payload


def _write_cache(key: str, value: dict[str, Any], expire_seconds: int) -> None:
    set_cached_json(key, value, expire_seconds=expire_seconds)
    if not FLIGHT_LOCAL_CACHE_ENABLED:
        return
    now = time.monotonic()
    expires_at = now + max(expire_seconds, 1)
    with _local_cache_lock:
        expired_keys = [k for k, (exp, _) in _local_cache.items() if exp <= now]
        for expired_key in expired_keys:
            _local_cache.pop(expired_key, None)
        if key not in _local_cache and len(_local_cache) >= _LOCAL_CACHE_MAX_ENTRIES:
            oldest_key = next(iter(_local_cache))
            _local_cache.pop(oldest_key, None)
        _local_cache[key] = (expires_at, value)


def _normalize_key(text: str) -> str:
    return " ".join(text.strip().lower().split())


def _extract_city(city: str | None) -> str:
    if not city:
        return ""
    return city.split("→")[0].split("->")[0].strip()


def _parse_serpapi_timestamp(raw: str | None) -> datetime | None:
    if not raw or not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    try:
        return datetime.fromisoformat(cleaned)
    except ValueError:
        return None


def resolve_serpapi_location_id(city: str, api_key: str) -> str | None:
    """Resolve a city name to local IATA codes (0 API calls) or fallback to cached SerpApi autocomplete."""
    local_id = resolve_local_location_id(city, allow_multi=True)
    if local_id:
        return local_id

    clean_city = _extract_city(city)
    if not clean_city:
        return None
    cache_key = f"serpapi:loc:v1:{_normalize_key(clean_city)}"
    cached = _read_cache(cache_key)
    if isinstance(cached, dict) and "location_id" in cached:
        loc_val = cached.get("location_id")
        return str(loc_val) if loc_val else None

    with httpx.Client(timeout=SERPAPI_TIMEOUT_SECONDS) as client:
        resp = client.get(
            SERPAPI_BASE_URL,
            params={
                "engine": "google_flights_autocomplete",
                "q": clean_city,
                "hl": "en",
                "api_key": api_key,
            },
        )
        resp.raise_for_status()
        payload = resp.json()

    loc_id: str | None = None
    suggestions = payload.get("suggestions") or []
    for item in suggestions:
        if not isinstance(item, dict):
            continue
        direct_id = str(item.get("id") or "").strip()
        if direct_id:
            loc_id = direct_id
            break
        airports = item.get("airports") or []
        for airport in airports:
            if isinstance(airport, dict) and airport.get("id"):
                loc_id = str(airport["id"]).strip()
                break
        if loc_id:
            break

    _write_cache(cache_key, {"location_id": loc_id}, expire_seconds=86400 * 30)
    return loc_id


def _parse_flight_option(
    item: dict[str, Any],
    fallback_url: str | None,
) -> dict[str, Any] | None:
    segments = item.get("flights") or []
    if not segments:
        return None

    first_seg = segments[0]
    last_seg = segments[-1]
    dep_airport = first_seg.get("departure_airport") or {}
    arr_airport = last_seg.get("arrival_airport") or {}
    dep_dt = _parse_serpapi_timestamp(dep_airport.get("time"))
    arr_dt = _parse_serpapi_timestamp(arr_airport.get("time"))

    flight_numbers = [
        " ".join(str(seg.get("flight_number") or "").split())
        for seg in segments
        if seg.get("flight_number")
    ]
    service_number = " / ".join(flight_numbers) if flight_numbers else None

    total_duration_raw = item.get("total_duration")
    total_duration_min = int(total_duration_raw) if isinstance(total_duration_raw, (int, float)) else None
    duration_hours = (
        round(total_duration_min / 60.0, 1)
        if total_duration_min is not None and total_duration_min > 0
        else None
    )

    price_raw = item.get("price")
    cost_pp = float(price_raw) if isinstance(price_raw, (int, float)) else None

    day_offset = (
        max((arr_dt.date() - dep_dt.date()).days, 0)
        if dep_dt is not None and arr_dt is not None
        else 0
    )

    airlines = list(
        dict.fromkeys(
            str(seg.get("airline") or "").strip()
            for seg in segments
            if str(seg.get("airline") or "").strip()
        )
    )
    carrier = " / ".join(airlines) if airlines else None

    return {
        "carrier": carrier,
        "service_number": service_number,
        "flight_numbers": flight_numbers,
        "departure_hub": str(dep_airport.get("id") or "").strip() or None,
        "arrival_hub": str(arr_airport.get("id") or "").strip() or None,
        "departure_time": dep_dt.strftime("%H:%M") if dep_dt else None,
        "arrival_time": arr_dt.strftime("%H:%M") if arr_dt else None,
        "arrival_day_offset": day_offset,
        "total_duration_min": total_duration_min,
        "estimated_duration_hours": duration_hours,
        "stops": max(len(segments) - 1, 0),
        "cost_per_person_usd": cost_pp,
        "booking_token": str(item.get("booking_token") or "").strip() or None,
        "booking_url": str(item.get("google_flights_url") or fallback_url or "").strip() or None,
        "is_estimated": False,
    }


def fetch_serpapi_flights(
    from_city: str,
    to_city: str,
    departure_date: str,
    api_key: str,
    limit: int = 3,
) -> tuple[list[dict[str, Any]], str | None]:
    """Fetch live one-way Google Flights options via SerpApi keyed by resolved location IDs."""
    origin_id = resolve_serpapi_location_id(from_city, api_key)
    dest_id = resolve_serpapi_location_id(to_city, api_key)
    if not origin_id or not dest_id:
        return [], None

    cache_key = f"flights:v1:{origin_id}:{dest_id}:{departure_date}"
    cached = _read_cache(cache_key)
    if isinstance(cached, dict) and isinstance(cached.get("options"), list):
        return cached["options"], cached.get("google_flights_url")

    with httpx.Client(timeout=SERPAPI_TIMEOUT_SECONDS) as client:
        resp = client.get(
            SERPAPI_BASE_URL,
            params={
                "engine": "google_flights",
                "type": "2",
                "departure_id": origin_id,
                "arrival_id": dest_id,
                "outbound_date": departure_date,
                "currency": "USD",
                "hl": "en",
                "api_key": api_key,
            },
        )
        resp.raise_for_status()
        payload = resp.json()

    metadata = payload.get("search_metadata") or {}
    google_flights_url = str(metadata.get("google_flights_url") or "").strip() or None

    raw_items = [
        item
        for item in [*(payload.get("best_flights") or []), *(payload.get("other_flights") or [])]
        if isinstance(item, dict)
    ]
    options: list[dict[str, Any]] = []
    for item in raw_items:
        parsed = _parse_flight_option(item, fallback_url=google_flights_url)
        if parsed is not None:
            options.append(parsed)
        if len(options) >= limit:
            break

    _write_cache(
        cache_key,
        {"options": options, "google_flights_url": google_flights_url},
        expire_seconds=REDIS_FLIGHT_TTL_SECONDS,
    )
    return options, google_flights_url


def lookup_live_flight_schedule(
    from_city: str,
    to_city: str,
    departure_date: str | None,
    limit: int = 3,
) -> tuple[list[dict[str, Any]], str | None]:
    """Query SerpApi Google Flights when SERPAPI_API_KEY and departure_date are present."""
    if not SERPAPI_API_KEY or not departure_date:
        return [], None
    try:
        return fetch_serpapi_flights(
            from_city=from_city,
            to_city=to_city,
            departure_date=departure_date,
            api_key=SERPAPI_API_KEY,
            limit=limit,
        )
    except httpx.HTTPStatusError as exc:
        status_code = exc.response.status_code
        if status_code == 429:
            logger.warning(
                "SerpApi Google Flights quota exhausted (HTTP 429) for %s -> %s on %s; falling back to estimate.",
                from_city,
                to_city,
                departure_date,
            )
        elif status_code in (401, 403):
            logger.warning(
                "SerpApi Google Flights authorization failed (HTTP %d) for %s -> %s on %s; falling back to estimate.",
                status_code,
                from_city,
                to_city,
                departure_date,
            )
        else:
            logger.warning(
                "SerpApi Google Flights HTTP %d (%s -> %s on %s): %s",
                status_code,
                from_city,
                to_city,
                departure_date,
                exc,
            )
        return [], None
    except Exception as exc:
        logger.warning(
            "SerpApi Google Flights lookup failed (%s -> %s on %s): %s",
            from_city,
            to_city,
            departure_date,
            exc,
        )
        return [], None


def suggest_estimated_window(mode: str, duration_hours: float) -> dict[str, Any]:
    """Compute a deterministic departure/arrival estimate without inventing a flight number."""
    dep_minutes = 9 * 60 + 30
    total_arr_minutes = dep_minutes + max(int(round(duration_hours * 60)), 60)
    day_offset = total_arr_minutes // 1440
    arr_mod = total_arr_minutes % 1440
    arr_h, arr_m = divmod(arr_mod, 60)
    return {
        "suggested_departure_window": "09:00-11:00",
        "departure_time": "09:30",
        "arrival_time": f"{arr_h:02d}:{arr_m:02d}",
        "arrival_day_offset": day_offset,
        "service_number": None,
        "flight_numbers": [],
        "carrier": None,
        "is_estimated": True,
    }
