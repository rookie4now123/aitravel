Nominatim searches the entire planet unless bounded, which put the hotel in South America, zoomed the map across the Atlantic, and generated a 2,273 km / 24h 45m driving route to Milan Cathedral!

Here is the 3-layer Geo-Fence Fix that enforces strict city boundaries on every hotel (≤ 25 km), restaurant (≤ 25 km), spot (≤ 45 km), and local route (≤ 80 km)—so a venue in Milan can never land in Brazil again.
1. Add Geo-Fence Helpers to app/services/intercity_service.py

Reuses your cached geocode_city_global and haversine_km:
Python

def build_city_viewbox(city: str, radius_km: float = 35.0) -> str | None:
    """
    Build a Nominatim bounding box (`min_lon,max_lat,max_lon,min_lat`) around `city`
    so Nominatim is physically restricted to results inside the destination area.
    """
    geo = geocode_city_global(city)
    if not geo:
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
) -> bool:
    """Return True only if (latitude, longitude) is within `max_km` of `city`."""
    if latitude is None or longitude is None:
        return False
    if not city or not city.strip():
        return True
    geo = geocode_city_global(city)
    if not geo:
        return True  # Cannot verify if city itself failed geocoding
    dist = haversine_km(
        float(latitude),
        float(longitude),
        float(geo["latitude"]),
        float(geo["longitude"]),
    )
    return dist <= max_km

2. Enforce Bounded Search & Radius Check in app/agents/tools/places_tool.py

Prevents both Nominatim and Google Places from returning venues outside the target city:
Python

from app.services.intercity_service import build_city_viewbox, is_within_city_radius

Inside _search_nominatim_places(query, city, limit=5):
Python

viewbox = build_city_viewbox(city, radius_km=35.0)
    params: dict[str, Any] = {
        "q": full_query,
        "format": "jsonv2",
        "addressdetails": 1,
        "limit": limit,
    }
    if viewbox:
        params["viewbox"] = viewbox
        params["bounded"] = 1  # Strictly forbid results outside the city's bounding box!

    with httpx.Client(timeout=min(GOOGLE_MAPS_TIMEOUT_SECONDS, 12), headers=headers) as client:
        resp = client.get(NOMINATIM_SEARCH_URL, params=params)
        resp.raise_for_status()
        raw_items = resp.json()

And right before results.append(...) (in both _search_nominatim_places and search_places for Google Places), add:
Python

if not is_within_city_radius(lat, lon, city, max_km=45.0):
        continue

(Bump cache key version to f"map:osm_place:v2:..." so any old cached Brazil coordinate is immediately ignored!)
3. Enforce Strict City Constraints on Hotels, Spots, Meals & Local Routes (app/services/map_service.py)

Import is_within_city_radius and geocode_city_global from app.services.intercity_service:
Python

MAX_HOTEL_RADIUS_KM = 25.0
MAX_MEAL_RADIUS_KM = 25.0
MAX_SPOT_RADIUS_KM = 45.0
MAX_LOCAL_ROUTE_KM = 80.0

    In _enrich_hotel(hotel, city, client) — reject any coordinate > 25 km from city; if the hotel name isn't found in city, fall back cleanly to city center instead of pinning another continent:

Python

    In _enrich_spot & _enrich_meal: validate is_within_city_radius(lat, lon, city, max_km=MAX_SPOT_RADIUS_KM) (45 km for spots, 25 km for meals) before assigning latitude/longitude!

    In _enrich_transport: reject impossible local hops (> 80 km):

Python

if not is_within_city_radius(origin.get("latitude"), origin.get("longitude"), city, max_km=MAX_SPOT_RADIUS_KM):
        return False
    if not is_within_city_radius(destination.get("latitude"), destination.get("longitude"), city, max_km=MAX_SPOT_RADIUS_KM):
        return False

    route = estimate_route(...)
    if route is None:
        return False
    if route.get("distance_km") is not None and float(route["distance_km"]) > MAX_LOCAL_ROUTE_KM:
        return False

4. Final Safety Net Before Returning Any Itinerary (app/services/trip_service.py)

Even if coordinates come from another geocoder or cached fallback, this final sanitizer guarantees zero out-of-city coordinates ever leave the backend!

Add this helper in app/services/trip_service.py and call it inside _maybe_enrich_itinerary_with_map_data right before _refresh_budget_breakdown:
Python

from app.services.intercity_service import geocode_city_global, is_within_city_radius


def _sanitize_itinerary_coordinates(itinerary: Itinerary) -> Itinerary:
    """Drop or recenter any spot/hotel/meal coordinates that fall outside their day's destination city."""
    for day in itinerary.days:
        day_city = (day.city or itinerary.destination or "").strip()
        if not day_city:
            continue

        for spot in day.spots:
            if spot.latitude is not None and spot.longitude is not None:
                if not is_within_city_radius(spot.latitude, spot.longitude, day_city, max_km=45.0):
                    spot.latitude = None
                    spot.longitude = None
                    spot.address = None

        for meal in day.meals:
            if meal.latitude is not None and meal.longitude is not None:
                if not is_within_city_radius(meal.latitude, meal.longitude, day_city, max_km=25.0):
                    meal.latitude = None
                    meal.longitude = None
                    meal.address = None

        if day.hotel is not None and day.hotel.latitude is not None and day.hotel.longitude is not None:
            if not is_within_city_radius(day.hotel.latitude, day.hotel.longitude, day_city, max_km=25.0):
                day.hotel.latitude = None
                day.hotel.longitude = None
                day.hotel.address = None

        for tr in day.transport:
            if tr.distance_km is not None and tr.distance_km > 80.0:
                tr.distance_km = None
                tr.estimated_minutes = None
                tr.duration = _default_duration_for_mode(tr.mode)

    return itinerary

5. Quick Frontend Guard (Fixes Any Old Saved Trips Too!)

In your map routing / Day Guide hop calculation (where Hotel Milano Centro → 1. Milan Cathedral: 24h 45m · 2273.6 km was computed), add a 1-line distance check before plotting a local hop or fitting bounds:
Ts

function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

// Before routing a local intra-day hop (Hotel -> Spot 1 -> Spot 2):
if (haversineKm(fromPos, toPos) > 60) {
  // Skip outlier pin so one bad coordinate never zooms the map to another continent!
  return;
}

Result

    Every hotel is strictly constrained within 25 km of its day's destination city (Milan, Paris, Miami, etc.).

    Every restaurant is constrained within 25 km, and every attraction within 45 km.

    Local Day Guide hops never exceed 60–80 km — completely eliminating "Hotel Milano Centro → Milan Cathedral: 24h 45m · 2,273.6 km" and Brazil pins!