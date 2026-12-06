from __future__ import annotations

from collections import OrderedDict
import logging
import threading
from typing import Any

import httpx

from app.core.config import REDIS_MAP_TTL_SECONDS
from app.schemas.trip import Itinerary
from app.services.cache_service import get_cached_json, set_cached_json


logger = logging.getLogger(__name__)

WIKIPEDIA_API_URL = "https://en.wikipedia.org/w/api.php"
NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
USER_AGENT = "TripPlannerAgent/1.0 (https://localhost; travel-planner-backend)"

EXCLUDED_IMAGE_TOKENS = (
    ".svg",
    ".gif",
    "flag_of_",
    "coat_of_arms",
    "locator_map",
    "location_map",
    "blank_map",
    "map_of_",
    "emblem_of_",
    "seal_of_",
    "logo",
    "pictogram",
)

_PLACEHOLDER_SPOT_TOKENS = (
    "flexible schedule",
    "free activity",
    "free time",
)


def _is_placeholder_spot(name: str | None) -> bool:
    lower = (name or "").strip().lower()
    return not lower or any(token in lower for token in _PLACEHOLDER_SPOT_TOKENS)


def _is_placeholder_hotel(name: str | None) -> bool:
    lower = (name or "").strip().lower()
    return not lower or "accommodation" in lower

_mem_lock = threading.Lock()
_photo_mem_cache: OrderedDict[str, str] = OrderedDict()
_geo_mem_cache: OrderedDict[str, dict[str, Any]] = OrderedDict()
_MAX_MEM_CACHE = 400
_MAX_UNCACHED_NOMINATIM_PER_TRIP = 6
_MAX_UNCACHED_WIKI_SPOTS_PER_TRIP = 6


def _norm(value: str) -> str:
    return " ".join(value.strip().lower().split())


def _is_valid_photo_url(url: str | None) -> bool:
    if not url or not url.startswith(("https://", "http://")):
        return False
    lower = url.lower()
    return not any(token in lower for token in EXCLUDED_IMAGE_TOKENS)


def _mem_get(store: OrderedDict, key: str):
    with _mem_lock:
        if key in store:
            store.move_to_end(key)
            return store[key]
    return None


def _mem_set(store: OrderedDict, key: str, value: Any) -> None:
    with _mem_lock:
        store[key] = value
        store.move_to_end(key)
        while len(store) > _MAX_MEM_CACHE:
            store.popitem(last=False)


def _query_wikipedia_thumbnail(client: httpx.Client, title: str, width: int) -> str | None:
    resp = client.get(
        WIKIPEDIA_API_URL,
        params={
            "action": "query",
            "prop": "pageimages",
            "piprop": "thumbnail",
            "pithumbsize": width,
            "redirects": 1,
            "format": "json",
            "formatversion": 2,
            "titles": title,
        },
    )
    resp.raise_for_status()
    pages = resp.json().get("query", {}).get("pages", [])
    if not pages:
        return None
    thumb = (pages[0].get("thumbnail") or {}).get("source")
    return str(thumb) if _is_valid_photo_url(thumb) else None


def _search_wikipedia_thumbnail(client: httpx.Client, query: str, width: int) -> str | None:
    resp = client.get(
        WIKIPEDIA_API_URL,
        params={
            "action": "query",
            "generator": "search",
            "gsrsearch": query,
            "gsrlimit": 3,
            "prop": "pageimages",
            "piprop": "thumbnail",
            "pithumbsize": width,
            "format": "json",
            "formatversion": 2,
        },
    )
    resp.raise_for_status()
    pages = resp.json().get("query", {}).get("pages", [])
    if not pages:
        return None
    pages.sort(key=lambda p: int(p.get("index", 99)))
    for page in pages:
        thumb = (page.get("thumbnail") or {}).get("source")
        if _is_valid_photo_url(thumb):
            return str(thumb)
    return None


def fetch_wikipedia_image_url(
    query: str,
    width: int = 1000,
    client: httpx.Client | None = None,
) -> tuple[str | None, bool]:
    """
    Fetch a real Wikimedia/Wikipedia photo URL for a city or landmark.
    Returns (url_or_none, was_cache_hit).
    """
    clean = query.strip()
    if not clean:
        return None, True

    cache_key = f"media:wiki:{_norm(clean)}:{width}"
    mem_val = _mem_get(_photo_mem_cache, cache_key)
    if mem_val is not None:
        return (mem_val or None), True

    cached = get_cached_json(cache_key)
    if isinstance(cached, dict) and "url" in cached:
        url = cached["url"]
        _mem_set(_photo_mem_cache, cache_key, url or "")
        return (url or None), True

    url: str | None = None
    try:
        if client is not None:
            url = _query_wikipedia_thumbnail(client, clean, width) or _search_wikipedia_thumbnail(
                client, clean, width
            )
        else:
            with httpx.Client(timeout=4.5, headers={"User-Agent": USER_AGENT}) as local_client:
                url = _query_wikipedia_thumbnail(local_client, clean, width) or _search_wikipedia_thumbnail(
                    local_client, clean, width
                )
    except Exception as exc:
        logger.debug("Wikipedia photo lookup failed for '%s': %s", clean, exc)
        return None, False

    _mem_set(_photo_mem_cache, cache_key, url or "")
    set_cached_json(cache_key, {"url": url}, expire_seconds=REDIS_MAP_TTL_SECONDS)
    return url, False


def _nominatim_geocode_place(
    place_name: str,
    city: str,
    client: httpx.Client,
) -> tuple[dict[str, Any] | None, bool]:
    """Free OpenStreetMap Nominatim lookup for a spot or hotel, returning (result, was_cache_hit)."""
    clean_name = place_name.strip()
    clean_city = city.strip()
    if not clean_name:
        return None, True

    cache_key = f"map:osm_pin:{_norm(clean_name)}:{_norm(clean_city)}"
    mem_val = _mem_get(_geo_mem_cache, cache_key)
    if mem_val is not None:
        return (mem_val if mem_val.get("latitude") is not None else None), True

    cached = get_cached_json(cache_key)
    if isinstance(cached, dict):
        _mem_set(_geo_mem_cache, cache_key, cached)
        return (cached if cached.get("latitude") is not None else None), True

    query = (
        f"{clean_name}, {clean_city}"
        if clean_city and clean_city.lower() not in clean_name.lower()
        else clean_name
    )
    payload: dict[str, Any] = {}
    try:
        resp = client.get(
            NOMINATIM_SEARCH_URL,
            params={"q": query, "format": "jsonv2", "limit": 1, "addressdetails": 0},
        )
        resp.raise_for_status()
        items = resp.json()
        if isinstance(items, list) and items:
            first = items[0]
            payload = {
                "latitude": float(first["lat"]),
                "longitude": float(first["lon"]),
                "address": first.get("display_name"),
                "poi_id": str(first.get("osm_id")) if first.get("osm_id") is not None else None,
            }
    except Exception as exc:
        logger.debug("Nominatim pin lookup failed for '%s': %s", query, exc)
        return None, False

    _mem_set(_geo_mem_cache, cache_key, payload)
    set_cached_json(cache_key, payload, expire_seconds=REDIS_MAP_TTL_SECONDS)
    return (payload if payload.get("latitude") is not None else None), False


def enrich_itinerary_with_free_media_and_pins(itinerary: Itinerary) -> Itinerary:
    """
    Fill missing hero_image_url, landmark spot.image_url (via Wikipedia PageImages),
    and missing SpotItem/HotelItem coordinates (via OpenStreetMap Nominatim).
    Never overwrites existing Google Maps data; deduplicates hotels and caps uncached requests.
    """
    primary_city = (
        (itinerary.destinations[0] if itinerary.destinations else itinerary.destination.split("→")[0])
        .strip()
    )

    uncached_nominatim = 0
    uncached_wiki_spots = 0
    hotel_geo_session_cache: dict[tuple[str, str], dict[str, Any] | None] = {}

    headers = {"User-Agent": USER_AGENT, "Accept-Language": "en"}
    with httpx.Client(timeout=4.5, headers=headers) as client:
        # 1. Wide City Hero Photo Banner
        if not itinerary.hero_image_url and primary_city:
            hero_url, _ = fetch_wikipedia_image_url(primary_city, width=1280, client=client)
            if hero_url:
                itinerary.hero_image_url = hero_url

        # 2. Spot photos & free Nominatim pins (spots + deduplicated hotels)
        for day in itinerary.days:
            day_city = (day.city or primary_city or "").strip()

            for spot in day.spots:
                if _is_placeholder_spot(spot.name):
                    continue

                if not spot.image_url and uncached_wiki_spots < _MAX_UNCACHED_WIKI_SPOTS_PER_TRIP:
                    spot_url, hit = fetch_wikipedia_image_url(
                        f"{spot.name} {day_city}".strip(),
                        width=800,
                        client=client,
                    )
                    if not hit:
                        uncached_wiki_spots += 1
                    if spot_url:
                        spot.image_url = spot_url

                if (
                    (spot.latitude is None or spot.longitude is None)
                    and uncached_nominatim < _MAX_UNCACHED_NOMINATIM_PER_TRIP
                ):
                    geo, hit = _nominatim_geocode_place(spot.name, day_city, client)
                    if not hit:
                        uncached_nominatim += 1
                    if geo:
                        spot.latitude = geo["latitude"]
                        spot.longitude = geo["longitude"]
                        spot.address = spot.address or geo.get("address")
                        spot.poi_id = spot.poi_id or geo.get("poi_id")

            if (
                day.hotel is not None
                and not _is_placeholder_hotel(day.hotel.name)
                and (day.hotel.latitude is None or day.hotel.longitude is None)
            ):
                hotel_key = (_norm(day.hotel.name), _norm(day_city))
                if hotel_key in hotel_geo_session_cache:
                    geo = hotel_geo_session_cache[hotel_key]
                elif uncached_nominatim < _MAX_UNCACHED_NOMINATIM_PER_TRIP:
                    geo, hit = _nominatim_geocode_place(day.hotel.name, day_city, client)
                    if not hit:
                        uncached_nominatim += 1
                    hotel_geo_session_cache[hotel_key] = geo
                else:
                    geo = None

                if geo:
                    day.hotel.latitude = geo["latitude"]
                    day.hotel.longitude = geo["longitude"]
                    day.hotel.address = day.hotel.address or geo.get("address")

    return itinerary