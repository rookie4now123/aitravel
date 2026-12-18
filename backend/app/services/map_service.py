from __future__ import annotations

import logging
import re
from typing import Any

import httpx

from app.core.config import (
    GOOGLE_MAPS_API_KEY,
    GOOGLE_MAPS_BASE_URL,
    GOOGLE_MAPS_DEFAULT_CITY,
    GOOGLE_MAPS_TIMEOUT_SECONDS,
    REDIS_MAP_TTL_SECONDS,
)
from app.schemas.trip import HotelItem, Itinerary, MealItem, SpotItem, TransportItem
from app.services.cache_service import get_cached_json, set_cached_json
from app.services.intercity_service import (
    extract_primary_city,
    geocode_city_global,
    is_within_city_radius,
    qualify_place_query,
)


logger = logging.getLogger(__name__)

MAX_HOTEL_RADIUS_KM = 25.0
MAX_MEAL_RADIUS_KM = 25.0
MAX_SPOT_RADIUS_KM = 45.0
MAX_LOCAL_ROUTE_KM = 80.0


def _ensure_google_maps_api_key() -> None:
    """Make sure Google Maps API Key is configured."""
    if not GOOGLE_MAPS_API_KEY:
        raise RuntimeError(
            "Current environment is not configured with GOOGLE_MAPS_API_KEY, cannot call Google Maps service."
        )


def _build_client() -> httpx.Client:
    """Create Google Maps HTTP API Client."""
    return httpx.Client(timeout=GOOGLE_MAPS_TIMEOUT_SECONDS)


def _request_google_maps(
    path: str,
    params: dict[str, Any],
    client: httpx.Client | None = None,
) -> dict[str, Any]:
    """Call Google Maps Web Service API and return JSON, optionally reusing an httpx.Client."""
    _ensure_google_maps_api_key()

    base_url = GOOGLE_MAPS_BASE_URL.rstrip("/")
    request_params = {
        **params,
        "key": GOOGLE_MAPS_API_KEY,
    }

    if client is not None:
        response = client.get(f"{base_url}{path}", params=request_params)
        response.raise_for_status()
        payload = response.json()
    else:
        with _build_client() as local_client:
            response = local_client.get(f"{base_url}{path}", params=request_params)
            response.raise_for_status()
            payload = response.json()

    status = payload.get("status")
    if status not in ("OK", "ZERO_RESULTS"):
        error_msg = payload.get("error_message") or status or "Unknown error"
        raise RuntimeError(f"Google Maps API failed ({status}): {error_msg}")

    return payload


def _parse_float(value: Any) -> float | None:
    """Convert value to float safely."""
    if value in (None, ""):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _normalize_cache_text(value: str | None) -> str:
    """Normalize the text used in cache keys."""
    if value is None:
        return ""
    return value.strip().lower()


def _extract_address_component(
    components: list[dict[str, Any]],
    *target_types: str,
    use_short_name: bool = False,
) -> str | None:
    """Extract the first matching address component name from Google Geocoding results."""
    key = "short_name" if use_short_name else "long_name"
    for component in components:
        types = component.get("types", [])
        if any(target in types for target in target_types):
            return component.get(key) or component.get("long_name")
    return None


def _build_photo_url(photos: Any, client: httpx.Client | None = None) -> str | None:
    """Resolve a public Google Places photo CDN URL without exposing GOOGLE_MAPS_API_KEY."""
    if not isinstance(photos, list) or not photos:
        return None
    first_photo = photos[0]
    if not isinstance(first_photo, dict):
        return None
    photo_ref = first_photo.get("photo_reference")
    if not photo_ref or not GOOGLE_MAPS_API_KEY:
        return None

    base_url = GOOGLE_MAPS_BASE_URL.rstrip("/")
    photo_endpoint = f"{base_url}/place/photo"
    params = {
        "maxwidth": 800,
        "photo_reference": photo_ref,
        "key": GOOGLE_MAPS_API_KEY,
    }

    try:
        if client is not None:
            resp = client.get(photo_endpoint, params=params, follow_redirects=False)
        else:
            with _build_client() as local_client:
                resp = local_client.get(photo_endpoint, params=params, follow_redirects=False)
        location = resp.headers.get("location")
        if location and location.startswith(("http://", "https://")) and "key=" not in location:
            return location
    except Exception as exc:
        logger.debug("Failed to resolve public Google Places photo redirect: %s", exc)
    return None


def geocode_address(
    address: str,
    city: str | None = None,
    client: httpx.Client | None = None,
) -> dict[str, Any] | None:
    """Get latitude and longitude information based on the address."""
    target_city = city or GOOGLE_MAPS_DEFAULT_CITY
    cache_key = f"map:geocode:{_normalize_cache_text(address)}:{_normalize_cache_text(target_city)}"
    cached_value = get_cached_json(cache_key)
    if cached_value is not None:
        logger.info("map geocode cache hit: address=%s city=%s", address, target_city)
        return cached_value
    logger.info("map geocode cache miss: address=%s city=%s", address, target_city)

    query_address = qualify_place_query(address, target_city, separator=", ")
    payload = _request_google_maps(
        "/geocode/json",
        {
            "address": query_address,
            "language": "en",
        },
        client=client,
    )

    results = payload.get("results", [])
    if not results:
        return None

    first = results[0]
    location = first.get("geometry", {}).get("location", {})
    components = first.get("address_components", [])

    result = {
        "formatted_address": first.get("formatted_address", address),
        "province": _extract_address_component(components, "administrative_area_level_1"),
        "city": _extract_address_component(components, "locality", "postal_town", "administrative_area_level_2"),
        "district": _extract_address_component(components, "sublocality", "neighborhood"),
        "country": _extract_address_component(components, "country"),
        "country_code": (
            (_extract_address_component(components, "country", use_short_name=True) or "").lower()
            or None
        ),
        "adcode": None,
        "place_id": first.get("place_id"),
        "latitude": _parse_float(location.get("lat")),
        "longitude": _parse_float(location.get("lng")),
    }
    set_cached_json(cache_key, result, expire_seconds=REDIS_MAP_TTL_SECONDS)
    return result


def search_places(
    keyword: str,
    city: str | None = None,
    page_size: int = 5,
    client: httpx.Client | None = None,
) -> list[dict[str, Any]]:
    """Search for POIs based on a keyword using Google Places Text Search."""
    target_city = city or GOOGLE_MAPS_DEFAULT_CITY
    cache_key = (
        f"map:place:{_normalize_cache_text(keyword)}:{_normalize_cache_text(target_city)}:{page_size}"
    )
    cached_value = get_cached_json(cache_key)
    if cached_value is not None:
        logger.info("map place cache hit: keyword=%s city=%s", keyword, target_city)
        return cached_value
    logger.info("map place cache miss: keyword=%s city=%s", keyword, target_city)

    query = qualify_place_query(keyword, target_city, separator=" in ")
    payload = _request_google_maps(
        "/place/textsearch/json",
        {
            "query": query,
            "language": "en",
        },
        client=client,
    )

    pois = payload.get("results", [])[:page_size]
    results: list[dict[str, Any]] = []
    for poi in pois:
        location = poi.get("geometry", {}).get("location", {})
        types = poi.get("types", [])
        results.append(
            {
                "name": poi.get("name"),
                "address": poi.get("formatted_address"),
                "cityname": target_city,
                "adname": None,
                "type": ", ".join(types) if isinstance(types, list) else None,
                "poi_id": poi.get("place_id"),
                "image_url": _build_photo_url(poi.get("photos"), client=client),
                "latitude": _parse_float(location.get("lat")),
                "longitude": _parse_float(location.get("lng")),
                "rating": _parse_float(poi.get("rating")),
            }
        )

    set_cached_json(cache_key, results, expire_seconds=REDIS_MAP_TTL_SECONDS)
    return results


def estimate_route(
    origin_longitude: float,
    origin_latitude: float,
    destination_longitude: float,
    destination_latitude: float,
    client: httpx.Client | None = None,
) -> dict[str, Any] | None:
    """Estimate the driving distance and duration between two points via Google Directions API."""
    cache_key = (
        "map:route:"
        f"{origin_longitude:.6f},{origin_latitude:.6f}:"
        f"{destination_longitude:.6f},{destination_latitude:.6f}"
    )
    cached_value = get_cached_json(cache_key)
    if cached_value is not None:
        logger.info(
            "map route cache hit: origin=%s,%s destination=%s,%s",
            origin_latitude,
            origin_longitude,
            destination_latitude,
            destination_longitude,
        )
        return cached_value
    logger.info(
        "map route cache miss: origin=%s,%s destination=%s,%s",
        origin_latitude,
        origin_longitude,
        destination_latitude,
        destination_longitude,
    )

    payload = _request_google_maps(
        "/directions/json",
        {
            "origin": f"{origin_latitude},{origin_longitude}",
            "destination": f"{destination_latitude},{destination_longitude}",
            "mode": "driving",
            "units": "metric",
        },
        client=client,
    )

    routes = payload.get("routes", [])
    if not routes:
        return None

    legs = routes[0].get("legs", [])
    if not legs:
        return None

    first_leg = legs[0]
    distance_meters = _parse_float(first_leg.get("distance", {}).get("value"))
    duration_seconds = _parse_float(first_leg.get("duration", {}).get("value"))

    result = {
        "distance_meters": distance_meters,
        "distance_km": round(distance_meters / 1000, 2) if distance_meters is not None else None,
        "duration_seconds": duration_seconds,
        "estimated_minutes": round(duration_seconds / 60) if duration_seconds is not None else None,
        "taxi_cost": None,
    }
    set_cached_json(cache_key, result, expire_seconds=REDIS_MAP_TTL_SECONDS)
    return result


def _pick_best_place(
    keyword: str,
    city: str | None = None,
    client: httpx.Client | None = None,
) -> dict[str, Any] | None:
    """Select the best place from POI search results, prefer the first one."""
    results = search_places(keyword=keyword, city=city, page_size=1, client=client)
    if not results:
        return None
    return results[0]


def _clean_address_text(raw_address: str | None, venue_name: str | None = None) -> str | None:
    if not raw_address:
        return raw_address
    from app.agents.tools.places_tool import clean_verbose_address

    return clean_verbose_address(raw_address, venue_name=venue_name)


def _enrich_spot(
    spot: SpotItem,
    city: str | None = None,
    client: httpx.Client | None = None,
) -> bool:
    """Complete the address, latitude, longitude, and POI information of a single spot."""
    place = _pick_best_place(spot.name, city=city, client=client)
    if place is not None and not is_within_city_radius(
        _parse_float(place.get("latitude")),
        _parse_float(place.get("longitude")),
        city,
        max_km=MAX_SPOT_RADIUS_KM,
    ):
        place = None
    if place is None and spot.location:
        candidate = _pick_best_place(spot.location, city=city, client=client)
        if candidate is not None and is_within_city_radius(
            _parse_float(candidate.get("latitude")),
            _parse_float(candidate.get("longitude")),
            city,
            max_km=MAX_SPOT_RADIUS_KM,
        ):
            place = candidate

    if place is None:
        query_address = spot.address or spot.location or spot.name
        geocode = geocode_address(query_address, city=city, client=client)
        if geocode is None or not is_within_city_radius(
            _parse_float(geocode.get("latitude")),
            _parse_float(geocode.get("longitude")),
            city,
            max_km=MAX_SPOT_RADIUS_KM,
        ):
            return False
        spot.address = _clean_address_text(geocode.get("formatted_address") or spot.address, spot.name)
        spot.latitude = geocode.get("latitude")
        spot.longitude = geocode.get("longitude")
        spot.poi_id = geocode.get("place_id") or spot.poi_id
        return True

    spot.address = _clean_address_text(place.get("address") or spot.address, spot.name)
    spot.image_url = place.get("image_url") or spot.image_url
    spot.latitude = place.get("latitude")
    spot.longitude = place.get("longitude")
    spot.poi_id = place.get("poi_id") or spot.poi_id
    return True


def _enrich_venue_coords(
    venue: HotelItem | MealItem,
    fallback_query: str | None = None,
    city: str | None = None,
    client: httpx.Client | None = None,
    max_radius_km: float = MAX_HOTEL_RADIUS_KM,
) -> bool:
    """Populate address and coordinates on a hotel or meal using Google Places + geocode fallback."""
    place = _pick_best_place(venue.name, city=city, client=client)
    if place is not None and not is_within_city_radius(
        _parse_float(place.get("latitude")),
        _parse_float(place.get("longitude")),
        city,
        max_km=max_radius_km,
    ):
        place = None
    if place is None and fallback_query:
        candidate = _pick_best_place(fallback_query, city=city, client=client)
        if candidate is not None and is_within_city_radius(
            _parse_float(candidate.get("latitude")),
            _parse_float(candidate.get("longitude")),
            city,
            max_km=max_radius_km,
        ):
            place = candidate

    if place is None:
        query_address = venue.address or fallback_query or venue.name
        geocode = geocode_address(query_address, city=city, client=client)
        if geocode is None or not is_within_city_radius(
            _parse_float(geocode.get("latitude")),
            _parse_float(geocode.get("longitude")),
            city,
            max_km=max_radius_km,
        ):
            return False
        venue.address = _clean_address_text(
            geocode.get("formatted_address") or venue.address,
            venue.name,
        )
        venue.latitude = geocode.get("latitude")
        venue.longitude = geocode.get("longitude")
        return True

    venue.address = _clean_address_text(place.get("address") or venue.address, venue.name)
    venue.latitude = place.get("latitude")
    venue.longitude = place.get("longitude")
    return True


def _enrich_hotel(
    hotel: HotelItem,
    city: str | None = None,
    client: httpx.Client | None = None,
) -> bool:
    """Complete the address and coordinates of a single hotel."""
    return _enrich_venue_coords(
        hotel,
        fallback_query=hotel.location,
        city=city,
        client=client,
        max_radius_km=MAX_HOTEL_RADIUS_KM,
    )


def _enrich_meal(
    meal: MealItem,
    city: str | None = None,
    client: httpx.Client | None = None,
) -> bool:
    """Complete the address and coordinates of a single restaurant/meal."""
    return _enrich_venue_coords(
        meal,
        fallback_query=None,
        city=city,
        client=client,
        max_radius_km=MAX_MEAL_RADIUS_KM,
    )


def _geocode_place_text(
    place_text: str | None,
    city: str | None = None,
    client: httpx.Client | None = None,
) -> dict[str, Any] | None:
    """Attempt to parse a text-based place into a result with coordinates."""
    if not place_text:
        return None

    place = _pick_best_place(place_text, city=city, client=client)
    if place is not None:
        return {
            "latitude": place.get("latitude"),
            "longitude": place.get("longitude"),
            "address": place.get("address"),
        }

    geocode = geocode_address(place_text, city=city, client=client)
    if geocode is not None:
        return {
            "latitude": geocode.get("latitude"),
            "longitude": geocode.get("longitude"),
            "address": geocode.get("formatted_address"),
        }
    return None


def _enrich_transport(
    transport: TransportItem,
    city: str | None = None,
    client: httpx.Client | None = None,
) -> bool:
    """Complete the distance and duration information of a single transport segment."""
    origin = _geocode_place_text(transport.from_place, city=city, client=client)
    destination = _geocode_place_text(transport.to_place, city=city, client=client)
    if not origin or not destination:
        return False

    if origin.get("latitude") is None or origin.get("longitude") is None:
        return False
    if destination.get("latitude") is None or destination.get("longitude") is None:
        return False
    if not is_within_city_radius(
        origin.get("latitude"),
        origin.get("longitude"),
        city,
        max_km=MAX_SPOT_RADIUS_KM,
    ):
        return False
    if not is_within_city_radius(
        destination.get("latitude"),
        destination.get("longitude"),
        city,
        max_km=MAX_SPOT_RADIUS_KM,
    ):
        return False

    route = estimate_route(
        origin_longitude=origin["longitude"],
        origin_latitude=origin["latitude"],
        destination_longitude=destination["longitude"],
        destination_latitude=destination["latitude"],
        client=client,
    )
    if route is None:
        return False
    if route.get("distance_km") is not None and float(route["distance_km"]) > MAX_LOCAL_ROUTE_KM:
        return False

    transport.distance_km = route.get("distance_km")
    transport.estimated_minutes = route.get("estimated_minutes")
    if route.get("estimated_minutes") is not None and not transport.duration:
        transport.duration = f"{route['estimated_minutes']} minutes"
    return True


def enrich_itinerary_with_map_data(itinerary: Itinerary, city: str | None = None) -> Itinerary:
    """Use Google Maps to complete the map fields in the itinerary, reusing one HTTP client."""
    enriched_count = 0

    with _build_client() as client:
        for day in itinerary.days:
            day_city = day.city or city or itinerary.destination
            for spot in day.spots:
                if getattr(spot, "kind", "sightseeing") != "sightseeing":
                    continue
                try:
                    if _enrich_spot(spot, city=day_city, client=client):
                        enriched_count += 1
                except Exception:
                    continue

            if day.hotel is not None:
                try:
                    if _enrich_hotel(day.hotel, city=day_city, client=client):
                        enriched_count += 1
                except Exception:
                    pass

            for meal in day.meals:
                try:
                    if _enrich_meal(meal, city=day_city, client=client):
                        enriched_count += 1
                except Exception:
                    continue

            for transport in day.transport:
                try:
                    if _enrich_transport(transport, city=day_city, client=client):
                        enriched_count += 1
                except Exception:
                    continue

    if enriched_count > 0:
        note = "Google Maps address, coordinates, or route estimation information completed."
        if note not in itinerary.source_notes:
            itinerary.source_notes.append(note)

    return itinerary


def _clean_place_query(raw_name: str) -> list[str]:
    """Build clean search candidates from verbose LLM spot/hotel titles."""
    text = re.sub(r"\([^)]*\)", "", raw_name or "").strip()
    candidates: list[str] = []
    if text:
        candidates.append(text)
    for sep in ("&", "/", " and ", " - ", ","):
        if sep in text:
            head = text.split(sep, 1)[0].strip()
            if head and len(head) >= 3 and head not in candidates:
                candidates.append(head)
    return candidates


def _match_verified_place(
    target_name: str,
    city_places: list[dict[str, Any]],
) -> dict[str, Any] | None:
    """Match an LLM spot/hotel name against places already returned by `search_places`."""
    if not target_name or not city_places:
        return None
    target_l = target_name.strip().lower()
    cleaned_l = re.sub(r"\([^)]*\)", "", target_l).strip()

    best_match: dict[str, Any] | None = None
    best_score = 0
    target_tokens = {w for w in re.findall(r"[a-z0-9]{3,}", cleaned_l)}

    for item in city_places:
        lat = _parse_float(item.get("latitude"))
        lon = _parse_float(item.get("longitude"))
        if lat is None or lon is None:
            continue
        cand_name = str(item.get("name") or "").strip().lower()
        if not cand_name:
            continue
        if cand_name == target_l or cand_name == cleaned_l:
            return item
        if len(cand_name) >= 4 and (cand_name in cleaned_l or cleaned_l in cand_name):
            score = len(cand_name) + 100
            if score > best_score:
                best_score = score
                best_match = item
            continue
        if target_tokens:
            cand_tokens = {w for w in re.findall(r"[a-z0-9]{3,}", cand_name)}
            overlap = len(target_tokens & cand_tokens)
            if overlap >= 2 and overlap > best_score:
                best_score = overlap
                best_match = item

    return best_match


def _nominatim_lookup_first(query: str, city: str) -> dict[str, Any] | None:
    from app.agents.tools.places_tool import _search_nominatim_places

    results = _search_nominatim_places(query=query, city=city, limit=5)
    return results[0] if results else None


def enrich_itinerary_with_free_map_data(
    itinerary: Itinerary,
    city: str | None = None,
    verified_places_by_city: dict[str, list[dict[str, Any]]] | None = None,
    max_lookups: int = 24,
) -> Itinerary:
    """
    Populate missing spot/hotel coordinates and addresses using:
      1) Places already retrieved by the agent's `search_places` tool (0 extra HTTP calls)
      2) Free cached OpenStreetMap Nominatim lookups ($0 API key)
    """
    places_map = verified_places_by_city or {}
    lookup_cache: dict[tuple[str, str], dict[str, Any] | None] = {}
    city_geo_cache: dict[str, dict[str, Any] | None] = {}
    lookups_used = 0
    enriched_count = 0

    def get_city_geo(target_city: str) -> dict[str, Any] | None:
        norm = _normalize_cache_text(target_city)
        if norm not in city_geo_cache:
            city_geo_cache[norm] = geocode_city_global(target_city) if norm else None
        return city_geo_cache[norm]

    def resolve_place(raw_name: str, day_city: str, max_radius_km: float) -> dict[str, Any] | None:
        nonlocal lookups_used
        city_key = _normalize_cache_text(day_city)
        day_city_geo = get_city_geo(day_city)
        city_candidates = places_map.get(city_key, [])
        matched = _match_verified_place(raw_name, city_candidates)
        if matched is not None and is_within_city_radius(
            _parse_float(matched.get("latitude")),
            _parse_float(matched.get("longitude")),
            day_city,
            max_km=max_radius_km,
            city_geo=day_city_geo,
        ):
            return matched

        for candidate in _clean_place_query(raw_name):
            cache_pair = (_normalize_cache_text(candidate), city_key)
            if cache_pair in lookup_cache:
                cached = lookup_cache[cache_pair]
                if cached is not None and is_within_city_radius(
                    _parse_float(cached.get("latitude")),
                    _parse_float(cached.get("longitude")),
                    day_city,
                    max_km=max_radius_km,
                    city_geo=day_city_geo,
                ):
                    return cached
                continue
            if lookups_used >= max_lookups:
                return None
            lookups_used += 1
            try:
                hit = _nominatim_lookup_first(candidate, day_city)
            except Exception:
                hit = None
            if hit and (_parse_float(hit.get("latitude")) is None or _parse_float(hit.get("longitude")) is None):
                hit = None
            lookup_cache[cache_pair] = hit
            if hit is not None and is_within_city_radius(
                _parse_float(hit.get("latitude")),
                _parse_float(hit.get("longitude")),
                day_city,
                max_km=max_radius_km,
                city_geo=day_city_geo,
            ):
                return hit
        return None

    for day in itinerary.days:
        day_city = extract_primary_city(day.city or city or itinerary.destination)
        if not day_city:
            continue

        for spot in day.spots:
            if getattr(spot, "kind", "sightseeing") != "sightseeing":
                continue
            if spot.latitude is not None and spot.longitude is not None:
                continue
            spot_l = (spot.name or "").lower()
            if "flexible schedule" in spot_l or "recommended attractions" in spot_l:
                continue
            hit = resolve_place(spot.name, day_city, MAX_SPOT_RADIUS_KM)
            if hit is not None:
                spot.latitude = _parse_float(hit.get("latitude"))
                spot.longitude = _parse_float(hit.get("longitude"))
                spot.address = _clean_address_text(hit.get("address") or spot.address, spot.name)
                spot.poi_id = hit.get("poi_id") or spot.poi_id
                enriched_count += 1

        if day.hotel is not None and (day.hotel.latitude is None or day.hotel.longitude is None):
            # Skip generic synthetic placeholder names like "Krakow Comfortable accommodation 1"
            if "accommodation" not in (day.hotel.name or "").lower():
                hit = resolve_place(day.hotel.name, day_city, MAX_HOTEL_RADIUS_KM)
                if hit is not None:
                    day.hotel.latitude = _parse_float(hit.get("latitude"))
                    day.hotel.longitude = _parse_float(hit.get("longitude"))
                    day.hotel.address = _clean_address_text(hit.get("address") or day.hotel.address, day.hotel.name)
                    enriched_count += 1

        for meal in day.meals:
            if meal.latitude is not None and meal.longitude is not None:
                continue
            meal_l = (meal.name or "").lower()
            if any(
                placeholder in meal_l
                for placeholder in ("local bistro", "traditional kitchen", "local street food")
            ):
                continue
            hit = resolve_place(meal.name, day_city, MAX_MEAL_RADIUS_KM)
            if hit is not None:
                meal.latitude = _parse_float(hit.get("latitude"))
                meal.longitude = _parse_float(hit.get("longitude"))
                meal.address = _clean_address_text(hit.get("address") or meal.address, meal.name)
                enriched_count += 1

    if enriched_count > 0:
        note = "OpenStreetMap coordinates completed for daily map pins."
        if note not in itinerary.source_notes:
            itinerary.source_notes.append(note)

    return itinerary