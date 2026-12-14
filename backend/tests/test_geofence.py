from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
from urllib.parse import parse_qs, urlparse

import pytest

from app.agents.tools import places_tool
from app.schemas.trip import (
    BudgetBreakdown,
    DayPlan,
    HotelItem,
    Itinerary,
    MealItem,
    SpotItem,
    TransportItem,
)
from app.services import intercity_service, map_service, media_service, trip_service


def test_word_boundary_city_qualification_and_viewbox_helpers() -> None:
    assert intercity_service.qualify_place_query("Hotel Milano Centro", "Milan") == "Hotel Milano Centro, Milan"
    assert intercity_service.qualify_place_query("Milan Cathedral", "Milan") == "Milan Cathedral"
    assert intercity_service.extract_primary_city("Milan → Rome") == "Milan"

    milan_geo = {
        "city": "Milan",
        "country": "Italy",
        "country_code": "it",
        "latitude": 45.4642,
        "longitude": 9.1900,
    }
    viewbox = intercity_service.build_city_viewbox("Milan", radius_km=35.0, city_geo=milan_geo)
    assert viewbox is not None
    min_lon, max_lat, max_lon, min_lat = [float(part) for part in viewbox.split(",")]
    assert min_lon < 9.1900 < max_lon
    assert min_lat < 45.4642 < max_lat

    assert intercity_service.is_within_city_radius(45.4641, 9.1919, "Milan", max_km=25.0, city_geo=milan_geo)
    assert not intercity_service.is_within_city_radius(-11.4387, -61.4472, "Milan", max_km=25.0, city_geo=milan_geo)


def test_nominatim_geofence_blocks_brazil_hotel_on_milan_trip(monkeypatch: pytest.MonkeyPatch) -> None:
    recorded_params: list[dict[str, list[str]]] = []

    class LocalNominatimHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args) -> None:  # noqa: A002
            return

        def do_GET(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            qs = parse_qs(parsed.query)
            recorded_params.append(qs)
            q_val = (qs.get("q") or [""])[0].lower()

            if q_val == "milan":
                payload = [
                    {
                        "name": "Milan",
                        "lat": "45.4642",
                        "lon": "9.1900",
                        "address": {"city": "Milan", "country": "Italy", "country_code": "it"},
                    }
                ]
            elif "hotel milano centro" in q_val:
                # Simulate an out-of-bounds Brazil result returned first and no Milan match
                payload = [
                    {
                        "osm_id": 999001,
                        "name": "Hotel Milano Centro",
                        "display_name": "Hotel Milano Centro, Cacoal, Rondônia, Brazil",
                        "lat": "-11.4387",
                        "lon": "-61.4472",
                    }
                ]
            elif "hotel gallia" in q_val:
                payload = [
                    {
                        "osm_id": 888001,
                        "name": "Hotel Milano Centro",
                        "display_name": "Hotel Milano Centro, Rondônia, Brazil",
                        "lat": "-11.4387",
                        "lon": "-61.4472",
                    },
                    {
                        "osm_id": 888002,
                        "name": "Excelsior Hotel Gallia",
                        "display_name": "Piazza Duca d'Aosta 9, Milan, Italy",
                        "lat": "45.4852",
                        "lon": "9.2041",
                    },
                ]
            elif "milan cathedral" in q_val:
                payload = [
                    {
                        "osm_id": 777001,
                        "name": "Milan Cathedral",
                        "display_name": "Piazza del Duomo, Milan, Italy",
                        "lat": "45.4641",
                        "lon": "9.1919",
                    }
                ]
            else:
                payload = []

            raw = json.dumps(payload).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    server = ThreadingHTTPServer(("127.0.0.1", 0), LocalNominatimHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    try:
        nominatim_url = f"http://127.0.0.1:{port}/nominatim"
        monkeypatch.setattr(intercity_service, "NOMINATIM_SEARCH_URL", nominatim_url)
        monkeypatch.setattr(places_tool, "NOMINATIM_SEARCH_URL", nominatim_url)
        monkeypatch.setattr(media_service, "NOMINATIM_SEARCH_URL", nominatim_url)
        media_service._geo_mem_cache.clear()

        # 1. places_tool bounds query with `, Milan`, viewbox, bounded=1, countrycodes=it, and rejects Brazil
        places_res = places_tool._search_nominatim_places("Hotel Milano Centro", "Milan", limit=5)
        assert places_res == []
        hotel_queries = [q for q in recorded_params if "hotel milano centro" in (q.get("q") or [""])[0].lower()]
        assert hotel_queries
        assert hotel_queries[0]["q"] == ["Hotel Milano Centro, Milan"]
        assert hotel_queries[0]["bounded"] == ["1"]
        assert hotel_queries[0]["countrycodes"] == ["it"]
        assert "viewbox" in hotel_queries[0]

        # 2. When a local result sits behind an out-of-area match, the local result is selected
        gallia_res = places_tool._search_nominatim_places("Hotel Gallia", "Milan", limit=5)
        assert len(gallia_res) == 1
        assert gallia_res[0]["name"] == "Excelsior Hotel Gallia"
        assert gallia_res[0]["latitude"] == pytest.approx(45.4852)

        # 3. Free enrichment + final sanitizer keep Milan Cathedral and leave Brazil hotel coords as None
        itinerary = Itinerary(
            trip_id="trip_milan_geofence",
            destination="Milan",
            destinations=["Milan"],
            summary="Milan trip",
            days=[
                DayPlan(
                    day_index=1,
                    date="2026-12-10",
                    city="Milan",
                    theme="Duomo",
                    spots=[SpotItem(name="Milan Cathedral", description="Cathedral")],
                    meals=[
                        MealItem(
                            meal_type="dinner",
                            name="Remote Bistro",
                            latitude=-11.4387,
                            longitude=-61.4472,
                            address="Brazil",
                        )
                    ],
                    hotel=HotelItem(name="Hotel Milano Centro", level="Comfortable", estimated_cost=180.0),
                    transport=[
                        TransportItem(
                            mode="car",
                            from_place="Hotel Milano Centro",
                            to_place="Milan Cathedral",
                            distance_km=2273.6,
                            estimated_minutes=1485,
                            duration="24h 45m",
                        )
                    ],
                )
            ],
            estimated_budget=200.0,
            budget_breakdown=BudgetBreakdown(total=200.0),
        )

        enriched = map_service.enrich_itinerary_with_free_map_data(itinerary, city="Milan")
        enriched = media_service.enrich_itinerary_with_free_media_and_pins(enriched)
        sanitized = trip_service._sanitize_itinerary_coordinates(enriched)

        day1 = sanitized.days[0]
        assert day1.spots[0].latitude == pytest.approx(45.4641)
        assert day1.spots[0].longitude == pytest.approx(9.1919)
        assert day1.hotel is not None
        assert day1.hotel.latitude is None
        assert day1.hotel.longitude is None
        assert day1.meals[0].latitude is None
        assert day1.meals[0].longitude is None
        assert day1.transport[0].distance_km is None
        assert day1.transport[0].estimated_minutes is None
    finally:
        server.shutdown()
        server.server_close()
