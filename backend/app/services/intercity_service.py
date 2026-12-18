from __future__ import annotations

from datetime import datetime
import logging
import math
import re
from typing import Any
from urllib.parse import quote_plus

import httpx

from app.core.config import (
    AMADEUS_BASE_URL,
    AMADEUS_CLIENT_ID,
    AMADEUS_CLIENT_SECRET,
    AMADEUS_TIMEOUT_SECONDS,
    GOOGLE_MAPS_API_KEY,
    REDIS_MAP_TTL_SECONDS,
)
from app.services.cache_service import get_cached_json, set_cached_json


logger = logging.getLogger(__name__)

NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
NOMINATIM_USER_AGENT = "TripPlannerAgent/1.0 (https://localhost; travel-planner-backend)"

# Coarse landmass groups to detect transoceanic / intercontinental legs deterministically
AMERICAS_COUNTRIES = {
    "us", "ca", "mx", "br", "ar", "cl", "co", "pe", "ec", "uy", "py", "bo", "ve",
    "cr", "pa", "cu", "do", "jm", "bs", "bb", "pr", "gt", "hn", "ni", "sv", "bz",
}
EURASIA_AFRICA_COUNTRIES = {
    "pl", "de", "fr", "es", "it", "pt", "nl", "be", "at", "ch", "cz", "sk", "hu",
    "hr", "si", "ro", "bg", "gr", "se", "no", "fi", "dk", "ee", "lv", "lt", "ua",
    "tr", "eg", "ma", "za", "ke", "ae", "sa", "qa", "il", "jo", "cn", "kr", "vn",
    "th", "my", "sg", "in", "kz", "ge", "am", "rs", "ba", "me", "al", "mk", "lu",
}
ISLAND_COUNTRIES = {
    "gb", "ie", "is", "jp", "tw", "ph", "id", "au", "nz", "cy", "mt", "bs", "cu", "jm", "lk", "mv",
    "pr", "do", "ht", "bb", "tt", "bm", "ky", "aw", "cw", "vi", "ag", "lc", "gd", "kn", "dm", "vc",
    "mu", "sc", "fj", "pg", "nc", "gu",
}
ISLAND_REGIONS_OR_CITIES = {
    "hawaii", "honolulu", "maui", "oahu", "kauai", "kona", "hilo",
    "canary islands", "canarias", "tenerife", "gran canaria", "lanzarote", "fuerteventura",
    "balearic islands", "illes balears", "mallorca", "palma", "ibiza", "menorca",
    "madeira", "funchal", "azores", "ponta delgada",
    "corsica", "corse", "ajaccio", "bastia",
    "sardinia", "sardegna", "cagliari", "olbia",
    "sicily", "sicilia", "palermo", "catania",
    "crete", "heraklion", "chania", "rhodes", "santorini", "mykonos", "corfu",
    "okinawa", "naha", "jeju", "tasmania", "hobart", "puerto rico", "san juan", "galapagos",
}


def _normalize_city(city: str) -> str:
    return " ".join(city.strip().lower().split())


def extract_primary_city(city: str | None) -> str:
    """Extract a single city string from route labels such as 'Paris → Milan'."""
    if not city:
        return ""
    return city.split("→")[0].split("->")[0].strip()


def qualify_place_query(query: str, city: str | None, separator: str = ", ") -> str:
    """Append `city` unless `city` already appears as a standalone token in `query`."""
    clean_query = (query or "").strip()
    clean_city = extract_primary_city(city)
    if not clean_city:
        return clean_query
    if not clean_query:
        return clean_city
    if re.search(rf"(?<!\w){re.escape(clean_city)}(?!\w)", clean_query, re.IGNORECASE):
        return clean_query
    return f"{clean_query}{separator}{clean_city}"


def geocode_city_global(city: str) -> dict[str, Any] | None:
    """Resolve city coordinates and country code globally (cached, works without paid API keys)."""
    clean_city = extract_primary_city(city)
    if not clean_city:
        return None

    cache_key = f"intercity:geo:{_normalize_city(clean_city)}"
    cached = get_cached_json(cache_key)
    if isinstance(cached, dict):
        return cached

    result: dict[str, Any] | None = None

    if GOOGLE_MAPS_API_KEY:
        try:
            from app.services.map_service import geocode_address as google_geocode_address

            g = google_geocode_address(clean_city, city=clean_city)
            if g and g.get("latitude") is not None and g.get("longitude") is not None:
                raw_cc = str(g.get("country_code") or "").strip().lower()
                result = {
                    "city": g.get("city") or clean_city,
                    "province": g.get("province"),
                    "country": g.get("country"),
                    "country_code": raw_cc or None,
                    "latitude": float(g["latitude"]),
                    "longitude": float(g["longitude"]),
                }
        except Exception as exc:
            logger.debug("Google city geocode failed for '%s': %s", clean_city, exc)

    if result is None:
        try:
            headers = {"User-Agent": NOMINATIM_USER_AGENT, "Accept-Language": "en"}
            with httpx.Client(timeout=10.0, headers=headers) as client:
                resp = client.get(
                    NOMINATIM_SEARCH_URL,
                    params={"q": clean_city, "format": "jsonv2", "addressdetails": 1, "limit": 1},
                )
                resp.raise_for_status()
                items = resp.json()
            if isinstance(items, list) and items:
                first = items[0]
                addr = first.get("address") or {}
                result = {
                    "city": first.get("name") or clean_city,
                    "province": addr.get("state") or addr.get("region") or addr.get("island"),
                    "country": addr.get("country"),
                    "country_code": str(addr.get("country_code") or "").lower() or None,
                    "latitude": float(first["lat"]),
                    "longitude": float(first["lon"]),
                }
        except Exception as exc:
            logger.warning("Nominatim city geocode failed for '%s': %s", clean_city, exc)

    if result is not None:
        set_cached_json(cache_key, result, expire_seconds=REDIS_MAP_TTL_SECONDS)
    return result


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute great-circle distance in kilometers between two GPS points."""
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lam = math.radians(lon2 - lon1)
    a = math.sin(d_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lam / 2) ** 2
    return round(2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a)), 1)


def build_city_viewbox(
    city: str | None,
    radius_km: float = 35.0,
    city_geo: dict[str, Any] | None = None,
) -> str | None:
    """Build a Nominatim `min_lon,max_lat,max_lon,min_lat` bounding box around `city`."""
    clean_city = extract_primary_city(city)
    geo = city_geo if city_geo is not None else (geocode_city_global(clean_city) if clean_city else None)
    if not geo or geo.get("latitude") is None or geo.get("longitude") is None:
        return None
    lat = float(geo["latitude"])
    lon = float(geo["longitude"])
    dlat = radius_km / 111.0
    dlon = radius_km / (111.0 * max(math.cos(math.radians(lat)), 0.2))
    min_lon = max(-180.0, lon - dlon)
    max_lon = min(180.0, lon + dlon)
    min_lat = max(-90.0, lat - dlat)
    max_lat = min(90.0, lat + dlat)
    return f"{min_lon:.5f},{max_lat:.5f},{max_lon:.5f},{min_lat:.5f}"


def is_within_city_radius(
    latitude: float | None,
    longitude: float | None,
    city: str | None,
    max_km: float = 35.0,
    city_geo: dict[str, Any] | None = None,
) -> bool:
    """Return True only if (latitude, longitude) lies within `max_km` of `city`."""
    if latitude is None or longitude is None:
        return False
    clean_city = extract_primary_city(city)
    if not clean_city:
        return True
    geo = city_geo if city_geo is not None else geocode_city_global(clean_city)
    if not geo or geo.get("latitude") is None or geo.get("longitude") is None:
        return True
    dist = haversine_km(
        float(latitude),
        float(longitude),
        float(geo["latitude"]),
        float(geo["longitude"]),
    )
    return dist <= max_km


def _is_island_place(geo: dict[str, Any] | None, fallback_name: str) -> bool:
    candidates = [fallback_name]
    if geo:
        candidates.extend([geo.get("city") or "", geo.get("province") or ""])
    joined = " ".join(candidates).lower()
    return any(region in joined for region in ISLAND_REGIONS_OR_CITIES)


def _is_transoceanic(
    c1: str | None,
    c2: str | None,
    dist_km: float,
    g_from: dict[str, Any] | None = None,
    g_to: dict[str, Any] | None = None,
    from_city: str = "",
    to_city: str = "",
) -> bool:
    if dist_km >= 5500:
        return True
    if (_is_island_place(g_from, from_city) or _is_island_place(g_to, to_city)) and dist_km > 120:
        return True
    if not c1 or not c2 or c1 == c2:
        return False
    in_americas_1 = c1 in AMERICAS_COUNTRIES
    in_americas_2 = c2 in AMERICAS_COUNTRIES
    if in_americas_1 != in_americas_2:
        return True
    if (c1 in ISLAND_COUNTRIES or c2 in ISLAND_COUNTRIES) and dist_km > 1200:
        return True
    return False


def build_intercity_booking_url(
    from_city: str,
    to_city: str,
    mode: str,
    departure_date: str | None = None,
) -> str:
    """Build a free clickable deep link for Google Flights or Google Maps directions."""
    mode_l = (mode or "flight").strip().lower()
    if any(k in mode_l for k in ("flight", "fly", "air", "plane")):
        date_suffix = f" on {departure_date}" if departure_date else ""
        q = quote_plus(f"Flights from {from_city} to {to_city}{date_suffix}")
        return f"https://www.google.com/travel/flights?q={q}"
    if any(k in mode_l for k in ("car", "driv", "auto", "road")):
        return (
            f"https://www.google.com/maps/dir/?api=1"
            f"&origin={quote_plus(from_city)}&destination={quote_plus(to_city)}&travelmode=driving"
        )
    return (
        f"https://www.google.com/maps/dir/?api=1"
        f"&origin={quote_plus(from_city)}&destination={quote_plus(to_city)}&travelmode=transit"
    )


def _parse_iso_duration_hours(raw_duration: str | None) -> float | None:
    if not raw_duration:
        return None
    match = re.match(r"^PT(?:(\d+)H)?(?:(\d+)M)?", raw_duration.strip().upper())
    if not match:
        return None
    hours = int(match.group(1) or 0)
    mins = int(match.group(2) or 0)
    if hours == 0 and mins == 0:
        return None
    return round(hours + (mins / 60.0), 1)


def _get_amadeus_token(client_id: str, client_secret: str) -> str | None:
    cached = get_cached_json("amadeus:oauth_token")
    if isinstance(cached, dict) and cached.get("access_token"):
        return str(cached["access_token"])

    with httpx.Client(timeout=AMADEUS_TIMEOUT_SECONDS) as client:
        resp = client.post(
            f"{AMADEUS_BASE_URL}/v1/security/oauth2/token",
            data={
                "grant_type": "client_credentials",
                "client_id": client_id,
                "client_secret": client_secret,
            },
        )
        resp.raise_for_status()
        data = resp.json()
        token = data.get("access_token")
        if not token:
            return None
        ttl = max(int(data.get("expires_in", 1700)) - 60, 60)
        set_cached_json("amadeus:oauth_token", {"access_token": token}, expire_seconds=ttl)
        return str(token)


def _resolve_city_iata(city: str, token: str) -> str | None:
    clean_city = extract_primary_city(city)
    if not clean_city:
        return None
    cache_key = f"amadeus:iata:{_normalize_city(clean_city)}"
    cached = get_cached_json(cache_key)
    if isinstance(cached, dict) and "iata" in cached:
        return cached.get("iata")

    with httpx.Client(timeout=AMADEUS_TIMEOUT_SECONDS) as client:
        resp = client.get(
            f"{AMADEUS_BASE_URL}/v1/reference-data/locations",
            params={"keyword": clean_city, "subType": "CITY,AIRPORT", "page[limit]": 1},
            headers={"Authorization": f"Bearer {token}"},
        )
        resp.raise_for_status()
        items = resp.json().get("data", [])
        iata = items[0].get("iataCode") if items else None
        set_cached_json(cache_key, {"iata": iata}, expire_seconds=86400 * 30)
        return str(iata) if iata else None


def fetch_flight_schedules(
    from_city: str,
    to_city: str,
    departure_date: str,
    client_id: str,
    client_secret: str,
    limit: int = 3,
) -> list[dict[str, Any]]:
    """Query live scheduled flights via Amadeus Self-Service API with Redis caching."""
    cache_key = f"flights:v1:{_normalize_city(from_city)}:{_normalize_city(to_city)}:{departure_date}"
    cached = get_cached_json(cache_key)
    if isinstance(cached, list):
        return cached

    token = _get_amadeus_token(client_id, client_secret)
    if not token:
        return []

    origin_iata = _resolve_city_iata(from_city, token)
    dest_iata = _resolve_city_iata(to_city, token)
    if not origin_iata or not dest_iata:
        return []

    with httpx.Client(timeout=AMADEUS_TIMEOUT_SECONDS) as client:
        resp = client.get(
            f"{AMADEUS_BASE_URL}/v2/shopping/flight-offers",
            params={
                "originLocationCode": origin_iata,
                "destinationLocationCode": dest_iata,
                "departureDate": departure_date,
                "adults": 1,
                "currencyCode": "USD",
                "max": limit,
            },
            headers={"Authorization": f"Bearer {token}"},
        )
        resp.raise_for_status()
        offers = resp.json().get("data", [])

    schedules: list[dict[str, Any]] = []
    for offer in offers:
        itineraries = offer.get("itineraries") or []
        if not itineraries:
            continue
        itinerary = itineraries[0]
        segments = itinerary.get("segments") or []
        if not segments:
            continue
        first_seg, last_seg = segments[0], segments[-1]
        dep_at = first_seg.get("departure", {}).get("at")
        arr_at = last_seg.get("arrival", {}).get("at")
        if not dep_at or not arr_at:
            continue
        dep_dt = datetime.fromisoformat(dep_at)
        arr_dt = datetime.fromisoformat(arr_at)
        day_offset = max((arr_dt.date() - dep_dt.date()).days, 0)
        carrier_code = str(first_seg.get("carrierCode") or "").strip()
        number = str(first_seg.get("number") or "").strip()
        service_number = f"{carrier_code}{number}" if carrier_code and number else None
        grand_total = (offer.get("price") or {}).get("grandTotal")

        schedules.append(
            {
                "carrier": carrier_code or None,
                "service_number": service_number,
                "departure_hub": first_seg.get("departure", {}).get("iataCode"),
                "arrival_hub": last_seg.get("arrival", {}).get("iataCode"),
                "departure_time": dep_dt.strftime("%H:%M"),
                "arrival_time": arr_dt.strftime("%H:%M"),
                "arrival_day_offset": day_offset,
                "stops": max(len(segments) - 1, 0),
                "estimated_duration_hours": _parse_iso_duration_hours(itinerary.get("duration")),
                "cost_per_person_usd": float(grand_total) if grand_total is not None else None,
                "is_estimated": False,
            }
        )

    set_cached_json(cache_key, schedules, expire_seconds=21600)
    return schedules


def _suggest_estimated_window(mode: str, duration_hours: float) -> dict[str, Any]:
    """Compute a deterministic departure/arrival estimate without inventing a flight number."""
    dep_minutes = 9 * 60 + 30
    total_arr_minutes = dep_minutes + max(int(round(duration_hours * 60)), 60)
    day_offset = total_arr_minutes // 1440
    arr_mod = total_arr_minutes % 1440
    arr_h, arr_m = divmod(arr_mod, 60)
    arr_str = f"{arr_h:02d}:{arr_m:02d}"
    return {
        "suggested_departure_window": "09:00-11:00",
        "departure_time": "09:30",
        "arrival_time": arr_str,
        "arrival_day_offset": day_offset,
        "service_number": None,
        "carrier": None,
        "is_estimated": True,
    }


def estimate_intercity_route(
    from_city: str,
    to_city: str,
    preferred_mode: str = "auto",
    travelers: int = 2,
    departure_date: str | None = None,
) -> dict[str, Any]:
    """
    Estimate distance, feasibility, duration, and realistic USD fare range between two cities globally.
    Supports 'auto' (defaults to flight for long-haul), 'flight', 'train', 'car', and 'vessel'.
    """
    pref = (preferred_mode or "auto").strip().lower()
    if pref not in ("auto", "flight", "train", "car", "vessel"):
        pref = "auto"

    g_from = geocode_city_global(from_city)
    g_to = geocode_city_global(to_city)

    if g_from and g_to:
        air_km = haversine_km(
            g_from["latitude"], g_from["longitude"],
            g_to["latitude"], g_to["longitude"],
        )
    else:
        air_km = 1200.0

    c1 = g_from.get("country_code") if g_from else None
    c2 = g_to.get("country_code") if g_to else None
    transoceanic = _is_transoceanic(
        c1,
        c2,
        air_km,
        g_from=g_from,
        g_to=g_to,
        from_city=from_city,
        to_city=to_city,
    )
    road_km = round(air_km * 1.24, 1)

    # Flight metrics (default for long-haul / transoceanic)
    flight_hours = round((air_km / 820.0) + (1.1 if air_km > 3000 else 0.75), 1)
    flight_fare_pp = round(max(75.0, min(950.0, 65.0 + air_km * 0.085)), 0)

    # Train metrics
    train_feasible = not transoceanic and air_km <= 4500
    train_hours = round((air_km * 1.15) / (145.0 if air_km > 400 else 105.0), 1) if train_feasible else None
    train_fare_pp = round(max(20.0, air_km * 0.11), 0) if train_feasible else None

    # Car / road trip metrics
    same_non_island_country = (
        c1 is not None
        and c1 == c2
        and not _is_island_place(g_from, from_city)
        and not _is_island_place(g_to, to_city)
    )
    both_mainland = (
        c1 is not None
        and c2 is not None
        and c1 not in ISLAND_COUNTRIES
        and c2 not in ISLAND_COUNTRIES
        and not _is_island_place(g_from, from_city)
        and not _is_island_place(g_to, to_city)
    )
    car_feasible = not transoceanic and (both_mainland or same_non_island_country)
    car_hours = round(road_km / 85.0, 1) if car_feasible else None
    car_cost_total = round(max(45.0, (road_km * 0.14) + 55.0), 0) if car_feasible else None

    # Vessel (ferry / cruise) metrics
    vessel_hours = round((air_km * 1.15) / 36.0, 1)
    vessel_note = (
        "Long-distance ocean cruise requires 7-14+ days; fly instead for normal vacations."
        if transoceanic
        else "Feasible only if both cities have coastal ferry/cruise ports (e.g., islands, Baltic, Mediterranean, Caribbean)."
    )

    warnings: list[str] = []
    if pref == "auto":
        recommended_mode = "flight" if (transoceanic or air_km >= 550) else "train" if train_feasible else "flight"
    elif pref == "flight":
        recommended_mode = "flight"
    elif pref == "train":
        if train_feasible:
            recommended_mode = "train"
            if train_hours and train_hours > 14:
                warnings.append(
                    f"Rail journey from {from_city} to {to_city} is ~{train_hours}h (~{int(math.ceil(train_hours / 12))} travel day(s)); consider flying if time is tight."
                )
        else:
            recommended_mode = "flight"
            warnings.append(
                f"Direct train is not feasible between {from_city} and {to_city} (transoceanic/separated by sea); switching to flight."
            )
    elif pref == "car":
        if car_feasible:
            recommended_mode = "car"
            if car_hours and car_hours > 10:
                drive_days = int(math.ceil(car_hours / 8.0))
                warnings.append(
                    f"Driving {from_city} -> {to_city} is ~{road_km:.0f} km (~{car_hours}h, requiring ~{drive_days} driving days with overnight stops). Consider flying + renting a car locally if trip is short."
                )
        else:
            recommended_mode = "flight"
            warnings.append(
                f"Driving is not possible between {from_city} and {to_city} (ocean/sea barrier); recommend flying and renting a car locally."
            )
    else:  # vessel
        if transoceanic:
            recommended_mode = "flight"
            warnings.append(
                f"A vessel/cruise between {from_city} and {to_city} (~{air_km:.0f} km) takes ~{int(math.ceil(vessel_hours / 24))} days at sea; defaulting to flight unless this is a long cruise."
            )
        else:
            recommended_mode = "vessel"
            warnings.append(vessel_note)

    safe_travelers = max(travelers, 1)
    if recommended_mode == "flight":
        rec_duration = flight_hours
        rec_cost_pp = flight_fare_pp
        rec_group_cost = round(rec_cost_pp * safe_travelers, 2)
        rec_dist = air_km
    elif recommended_mode == "train":
        rec_duration = train_hours or flight_hours
        rec_cost_pp = train_fare_pp or flight_fare_pp
        rec_group_cost = round(rec_cost_pp * safe_travelers, 2)
        rec_dist = round(air_km * 1.15, 1)
    elif recommended_mode == "car":
        rec_duration = car_hours or flight_hours
        rec_group_cost = float(car_cost_total or 120.0)
        rec_cost_pp = round(rec_group_cost / safe_travelers, 2)
        rec_dist = road_km
    else:
        rec_duration = vessel_hours
        rec_cost_pp = round(max(45.0, air_km * 0.16), 0)
        rec_group_cost = round(rec_cost_pp * safe_travelers, 2)
        rec_dist = round(air_km * 1.15, 1)

    scheduled_options: list[dict[str, Any]] = []
    if (
        recommended_mode == "flight"
        and departure_date
        and AMADEUS_CLIENT_ID
        and AMADEUS_CLIENT_SECRET
    ):
        try:
            scheduled_options = fetch_flight_schedules(
                from_city=g_from["city"] if g_from else from_city,
                to_city=g_to["city"] if g_to else to_city,
                departure_date=departure_date,
                client_id=AMADEUS_CLIENT_ID,
                client_secret=AMADEUS_CLIENT_SECRET,
            )
        except Exception as exc:
            logger.warning(
                "Live flight schedule lookup failed (%s -> %s on %s): %s",
                from_city,
                to_city,
                departure_date,
                exc,
            )

    if scheduled_options:
        top_option = scheduled_options[0]
        if top_option.get("cost_per_person_usd") is not None:
            rec_cost_pp = float(top_option["cost_per_person_usd"])
            rec_group_cost = round(rec_cost_pp * safe_travelers, 2)
        if top_option.get("estimated_duration_hours") is not None:
            rec_duration = float(top_option["estimated_duration_hours"])
        is_estimated = False
        suggested_window = None
    else:
        fallback_win = _suggest_estimated_window(recommended_mode, rec_duration)
        is_estimated = True
        suggested_window = fallback_win["suggested_departure_window"]

    return {
        "from_city": g_from["city"] if g_from else from_city,
        "to_city": g_to["city"] if g_to else to_city,
        "from_country": g_from.get("country") if g_from else None,
        "to_country": g_to.get("country") if g_to else None,
        "from_latitude": g_from.get("latitude") if g_from else None,
        "from_longitude": g_from.get("longitude") if g_from else None,
        "to_latitude": g_to.get("latitude") if g_to else None,
        "to_longitude": g_to.get("longitude") if g_to else None,
        "straight_line_km": air_km,
        "transoceanic": transoceanic,
        "requested_mode": pref,
        "recommended_mode": recommended_mode,
        "departure_date": departure_date,
        "is_estimated": is_estimated,
        "suggested_departure_window": suggested_window,
        "scheduled_options": scheduled_options,
        "estimated_distance_km": rec_dist,
        "estimated_duration_hours": rec_duration,
        "estimated_cost_per_person_usd": rec_cost_pp,
        "estimated_group_cost_usd": rec_group_cost,
        "booking_url": build_intercity_booking_url(
            from_city,
            to_city,
            recommended_mode,
            departure_date=departure_date,
        ),
        "warnings": warnings,
        "mode_comparison": {
            "flight": {"feasible": True, "hours": flight_hours, "est_usd_per_person": flight_fare_pp},
            "train": {"feasible": train_feasible, "hours": train_hours, "est_usd_per_person": train_fare_pp},
            "car": {"feasible": car_feasible, "hours": car_hours, "est_road_km": road_km if car_feasible else None, "est_usd_total_vehicle": car_cost_total},
            "vessel": {"feasible": not transoceanic, "hours": vessel_hours, "note": vessel_note},
        },
    }