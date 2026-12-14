from __future__ import annotations

import json
import logging
from typing import Any

import httpx
from langchain_core.tools import tool

from app.core.config import (
    GOOGLE_MAPS_API_KEY,
    GOOGLE_MAPS_TIMEOUT_SECONDS,
    REDIS_MAP_TTL_SECONDS,
)
from app.services.cache_service import get_cached_json, set_cached_json
from app.services.intercity_service import (
    build_city_viewbox,
    geocode_city_global,
    is_within_city_radius,
    qualify_place_query,
)
from app.services.map_service import search_places as google_search_places


logger = logging.getLogger(__name__)

NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
NOMINATIM_USER_AGENT = "TripPlannerAgent/1.0 (https://localhost; travel-planner-backend)"

_VERBOSE_ADDRESS_NOISE = {
    "metropolitan france",
    "france métropolitaine",
}


def clean_verbose_address(raw_address: str | None, venue_name: str | None = None) -> str | None:
    """Remove duplicated leading venue names and verbose regional suffixes from map addresses."""
    if not raw_address:
        return None

    parts = [p.strip() for p in raw_address.split(",") if p.strip()]
    venue_l = (venue_name or "").strip().lower()
    cleaned: list[str] = []
    seen_lower: set[str] = set()

    for part in parts:
        part_l = part.lower()
        if part_l in _VERBOSE_ADDRESS_NOISE:
            continue
        if part_l in seen_lower:
            continue
        if not cleaned and venue_l and part_l == venue_l:
            seen_lower.add(part_l)
            continue
        cleaned.append(part)
        seen_lower.add(part_l)

    return ", ".join(cleaned[:5]) if cleaned else raw_address.strip()


def _format_nominatim_address(item: dict[str, Any], venue_name: str) -> str | None:
    """Build a concise, human-friendly address from Nominatim's structured `address` object."""
    addr = item.get("address")
    if isinstance(addr, dict) and addr:
        street = " ".join(
            p
            for p in (
                addr.get("house_number"),
                addr.get("road") or addr.get("pedestrian") or addr.get("footway"),
            )
            if p
        ).strip()
        district = (
            addr.get("city_district")
            or addr.get("suburb")
            or addr.get("neighbourhood")
            or addr.get("quarter")
        )
        city = addr.get("city") or addr.get("town") or addr.get("village") or addr.get("municipality")
        postcode = addr.get("postcode")
        city_line = f"{postcode} {city}".strip() if (postcode and city) else (city or postcode)
        country = addr.get("country")

        segments = [seg for seg in (street, district, city_line, country) if seg]
        deduped: list[str] = []
        seen: set[str] = set()
        for seg in segments:
            if seg.lower() not in seen:
                deduped.append(seg)
                seen.add(seg.lower())
        if deduped:
            return ", ".join(deduped)

    return clean_verbose_address(item.get("display_name"), venue_name=venue_name)


def _normalize_key(value: str) -> str:
    return " ".join(value.strip().lower().split())


def _search_nominatim_places(query: str, city: str, limit: int = 5) -> list[dict[str, Any]]:
    """Free OpenStreetMap Nominatim fallback when GOOGLE_MAPS_API_KEY is not configured."""
    cache_key = f"map:osm_place:v2:{_normalize_key(query)}:{_normalize_key(city)}:{limit}"
    cached = get_cached_json(cache_key)
    if cached is not None:
        return cached

    full_query = qualify_place_query(query, city, separator=", ")
    city_geo = geocode_city_global(city) if city and city.strip() else None
    viewbox = build_city_viewbox(city, radius_km=35.0, city_geo=city_geo)
    params: dict[str, Any] = {
        "q": full_query,
        "format": "jsonv2",
        "addressdetails": 1,
        "limit": limit,
    }
    if viewbox:
        params["viewbox"] = viewbox
        params["bounded"] = 1
    if city_geo and city_geo.get("country_code"):
        params["countrycodes"] = city_geo["country_code"]

    headers = {
        "User-Agent": NOMINATIM_USER_AGENT,
        "Accept-Language": "en",
    }
    with httpx.Client(timeout=min(GOOGLE_MAPS_TIMEOUT_SECONDS, 12), headers=headers) as client:
        resp = client.get(
            NOMINATIM_SEARCH_URL,
            params=params,
        )
        resp.raise_for_status()
        raw_items = resp.json()

    results: list[dict[str, Any]] = []
    for item in raw_items if isinstance(raw_items, list) else []:
        name = item.get("name") or (item.get("display_name", "").split(",")[0].strip())
        if not name:
            continue
        try:
            lat = float(item["lat"]) if item.get("lat") is not None else None
            lon = float(item["lon"]) if item.get("lon") is not None else None
        except (TypeError, ValueError):
            lat, lon = None, None
        if not is_within_city_radius(lat, lon, city, max_km=45.0, city_geo=city_geo):
            continue

        results.append(
            {
                "name": name,
                "address": _format_nominatim_address(item, name),
                "type": item.get("type") or item.get("category"),
                "rating": None,
                "latitude": lat,
                "longitude": lon,
                "poi_id": str(item.get("osm_id")) if item.get("osm_id") is not None else None,
                "has_photo": False,
            }
        )

    set_cached_json(cache_key, results, expire_seconds=REDIS_MAP_TTL_SECONDS)
    return results


@tool
def search_places(query: str, city: str) -> str:
    """
    Search and verify real venues (attractions, museums, restaurants, cafes, hotels, viewpoints)
    in a destination city. Returns verified venue names, addresses, types, GPS coordinates, and
    ratings (when Google Maps API is configured, or OpenStreetMap Nominatim as free fallback).
    Use this to verify key venues and restaurants before putting them into the itinerary so you
    avoid hallucinating non-existent places and can group nearby spots sensibly.
    """
    provider = "google_places" if GOOGLE_MAPS_API_KEY else "openstreetmap_nominatim"
    places: list[dict[str, Any]] = []

    if GOOGLE_MAPS_API_KEY:
        try:
            raw_google = google_search_places(keyword=query, city=city, page_size=5)
            # Sanitize before returning to LLM: never expose raw photo URLs containing API keys.
            places = [
                {
                    "name": item.get("name"),
                    "address": item.get("address"),
                    "type": item.get("type"),
                    "rating": item.get("rating"),
                    "latitude": item.get("latitude"),
                    "longitude": item.get("longitude"),
                    "poi_id": item.get("poi_id"),
                    "has_photo": bool(item.get("image_url")),
                }
                for item in raw_google
                if item.get("name")
                and is_within_city_radius(
                    item.get("latitude"),
                    item.get("longitude"),
                    city,
                    max_km=45.0,
                )
            ]
        except Exception as exc:
            logger.warning("Google Places lookup failed for '%s' in '%s': %s", query, city, exc)
            provider = "openstreetmap_nominatim"

    if not places and provider == "openstreetmap_nominatim":
        try:
            places = _search_nominatim_places(query=query, city=city, limit=5)
        except Exception as exc:
            logger.warning("Nominatim lookup failed for '%s' in '%s': %s", query, city, exc)
            return json.dumps(
                {
                    "query": query,
                    "city": city,
                    "provider": provider,
                    "found": False,
                    "places": [],
                    "error": f"Place search failed: {exc}",
                },
                ensure_ascii=False,
            )

    return json.dumps(
        {
            "query": query,
            "city": city,
            "provider": provider,
            "found": len(places) > 0,
            "count": len(places),
            "places": places,
        },
        ensure_ascii=False,
    )