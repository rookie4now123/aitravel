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
from app.services.map_service import search_places as google_search_places


logger = logging.getLogger(__name__)

NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
NOMINATIM_USER_AGENT = "TripPlannerAgent/1.0 (https://localhost; travel-planner-backend)"


def _normalize_key(value: str) -> str:
    return " ".join(value.strip().lower().split())


def _search_nominatim_places(query: str, city: str, limit: int = 5) -> list[dict[str, Any]]:
    """Free OpenStreetMap Nominatim fallback when GOOGLE_MAPS_API_KEY is not configured."""
    cache_key = f"map:osm_place:{_normalize_key(query)}:{_normalize_key(city)}:{limit}"
    cached = get_cached_json(cache_key)
    if cached is not None:
        return cached

    full_query = f"{query}, {city}" if city.lower() not in query.lower() else query
    headers = {
        "User-Agent": NOMINATIM_USER_AGENT,
        "Accept-Language": "en",
    }
    with httpx.Client(timeout=min(GOOGLE_MAPS_TIMEOUT_SECONDS, 12), headers=headers) as client:
        resp = client.get(
            NOMINATIM_SEARCH_URL,
            params={
                "q": full_query,
                "format": "jsonv2",
                "addressdetails": 1,
                "limit": limit,
            },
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

        results.append(
            {
                "name": name,
                "address": item.get("display_name"),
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