from __future__ import annotations

from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
from urllib.parse import parse_qs, urlparse

from fastapi.testclient import TestClient
import pytest

from app.agents.tools import places_tool
from app.schemas.auth import AuthUserProfile
from app.schemas.trip import BudgetBreakdown, DayPlan, HotelItem, Itinerary, SpotItem
from app.services import intercity_service, weather_service
from app.services.auth import create_access_token
from app.services.storage_service import get_itinerary_by_trip_id, save_itinerary


def _build_loopback_server():
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, _format: str, *_args) -> None:
            return

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            params = parse_qs(parsed.query)
            if parsed.path == "/geo":
                payload = {
                    "results": [
                        {
                            "name": "Krakow",
                            "admin1": "Lesser Poland",
                            "country": "Poland",
                            "latitude": 50.0647,
                            "longitude": 19.9450,
                        }
                    ]
                }
            elif parsed.path == "/forecast":
                payload = {
                    "daily": {
                        "time": ["2026-12-21", "2026-12-22", "2026-12-23"],
                        "weather_code": [2, 63, 95],
                        "temperature_2m_max": [7.2, 5.4, 37.0],
                        "temperature_2m_min": [2.1, 1.5, -2.0],
                        "wind_direction_10m_dominant": [270, 225, 180],
                        "precipitation_probability_max": [30, 80, 10],
                    }
                }
            elif parsed.path == "/nominatim":
                query = (params.get("q") or [""])[0].lower()
                limit = int((params.get("limit") or ["5"])[0])
                if limit == 1:
                    payload = [
                        {
                            "name": "Krakow",
                            "lat": "50.0647",
                            "lon": "19.9450",
                            "address": {
                                "city": "Krakow",
                                "state": "Lesser Poland",
                                "country": "Poland",
                                "country_code": "pl",
                            },
                        }
                    ]
                elif "art gallery" in query:
                    payload = [
                        {
                            "name": "MOCAK Gallery",
                            "osm_id": 2001,
                            "type": "gallery",
                            "lat": "50.0472",
                            "lon": "19.9613",
                            "address": {
                                "house_number": "4",
                                "road": "Lipowa",
                                "city": "Krakow",
                                "postcode": "30-702",
                                "country": "Poland",
                            },
                        }
                    ]
                elif "covered market" in query:
                    payload = [
                        {
                            "name": "Stary Kleparz Covered Market",
                            "osm_id": 2002,
                            "type": "covered_market",
                            "lat": "50.0694",
                            "lon": "19.9389",
                            "address": {
                                "road": "Rynek Kleparski",
                                "city": "Krakow",
                                "country": "Poland",
                            },
                        }
                    ]
                elif "cafe" in query:
                    payload = [
                        {
                            "name": "Cafe Camelot",
                            "osm_id": 2003,
                            "type": "cafe",
                            "lat": "50.0630",
                            "lon": "19.9395",
                            "address": {
                                "road": "Świętego Tomasza",
                                "city": "Krakow",
                                "country": "Poland",
                            },
                        }
                    ]
                else:
                    payload = [
                        {
                            "name": "Planty Park",
                            "osm_id": 1999,
                            "type": "park",
                            "lat": "50.0620",
                            "lon": "19.9410",
                            "address": {
                                "city": "Krakow",
                                "country": "Poland",
                            },
                        },
                        {
                            "name": "National Museum in Krakow",
                            "osm_id": 2004,
                            "type": "museum",
                            "lat": "50.0604",
                            "lon": "19.9235",
                            "address": {
                                "house_number": "1",
                                "road": "al. 3 Maja",
                                "city": "Krakow",
                                "postcode": "30-062",
                                "country": "Poland",
                            },
                        },
                        {
                            "name": "Schindler Factory Museum",
                            "osm_id": 2005,
                            "type": "museum",
                            "lat": "50.0474",
                            "lon": "19.9617",
                            "address": {
                                "house_number": "4",
                                "road": "Lipowa",
                                "city": "Krakow",
                                "postcode": "30-702",
                                "country": "Poland",
                            },
                        },
                    ]
            else:
                self.send_response(404)
                self.end_headers()
                return

            body = json.dumps(payload).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    host, port = server.server_address
    return server, f"http://{host}:{port}"


@pytest.fixture()
def loopback_weather_and_places(monkeypatch: pytest.MonkeyPatch):
    server, base_url = _build_loopback_server()
    monkeypatch.setattr(weather_service, "GOOGLE_MAPS_API_KEY", "")
    monkeypatch.setattr(weather_service, "OPEN_METEO_GEOCODING_URL", f"{base_url}/geo")
    monkeypatch.setattr(weather_service, "OPEN_METEO_FORECAST_URL", f"{base_url}/forecast")
    monkeypatch.setattr(places_tool, "GOOGLE_MAPS_API_KEY", "")
    monkeypatch.setattr(places_tool, "NOMINATIM_SEARCH_URL", f"{base_url}/nominatim")
    monkeypatch.setattr(intercity_service, "GOOGLE_MAPS_API_KEY", "")
    monkeypatch.setattr(intercity_service, "NOMINATIM_SEARCH_URL", f"{base_url}/nominatim")
    try:
        yield base_url
    finally:
        server.shutdown()
        server.server_close()


def _sample_itinerary(trip_id: str = "trip_krakow_wx_1") -> Itinerary:
    return Itinerary(
        trip_id=trip_id,
        destination="Krakow",
        destinations=["Krakow"],
        summary="Three days in Krakow",
        intercity_legs=[],
        days=[
            DayPlan(
                day_index=1,
                date=date(2026, 12, 21),
                city="Krakow",
                theme="Arrival & Indoor Art",
                spots=[
                    SpotItem(
                        name="Central Park",
                        kind="sightseeing",
                        start_time="10:00",
                        end_time="12:00",
                    )
                ],
                meals=[],
                hotel=HotelItem(
                    name="Old Town Hotel",
                    level="Comfort",
                    estimated_cost=120.0,
                    latitude=50.0615,
                    longitude=19.9372,
                ),
                transport=[],
                notes=[],
            ),
            DayPlan(
                day_index=2,
                date=date(2026, 12, 22),
                city="Krakow",
                theme="Parks & Viewpoints",
                spots=[
                    SpotItem(
                        name="Central Park",
                        kind="sightseeing",
                        start_time="09:30",
                        end_time="11:30",
                        estimated_cost=0.0,
                        latitude=50.0620,
                        longitude=19.9410,
                    ),
                    SpotItem(
                        name="National Museum",
                        kind="sightseeing",
                        start_time="13:00",
                        end_time="15:00",
                        estimated_cost=18.0,
                        latitude=50.0604,
                        longitude=19.9235,
                    ),
                    SpotItem(
                        name="Sunset Viewpoint",
                        kind="sightseeing",
                        start_time="16:00",
                        end_time="17:30",
                        estimated_cost=0.0,
                        latitude=50.0490,
                        longitude=19.9580,
                    ),
                    SpotItem(
                        name="Park Shuttle",
                        kind="transit",
                        start_time="18:00",
                        end_time="18:30",
                        estimated_cost=0.0,
                    ),
                ],
                meals=[],
                hotel=HotelItem(
                    name="Old Town Hotel",
                    level="Comfort",
                    estimated_cost=120.0,
                    latitude=50.0615,
                    longitude=19.9372,
                ),
                transport=[],
                notes=[],
            ),
        ],
        estimated_budget=258.0,
        budget_breakdown=BudgetBreakdown(
            transport=0.0,
            hotel=240.0,
            meals=0.0,
            tickets=18.0,
            other=0.0,
            total=258.0,
        ),
        tips=[],
        packing_tips=[],
        source_notes=[],
    )


def test_is_primarily_outdoor_classification() -> None:
    assert weather_service.is_primarily_outdoor({"name": "Central Park"}) is True
    assert weather_service.is_primarily_outdoor({"name": "Sunset Viewpoint"}) is True
    assert weather_service.is_primarily_outdoor({"name": "Park Łazienkowski"}) is True
    assert weather_service.is_primarily_outdoor({"name": "National Museum"}) is False
    assert weather_service.is_primarily_outdoor({"name": "Covered Market"}) is False
    assert weather_service.is_primarily_outdoor(SpotItem(name="Park Shuttle", kind="transit")) is False


def test_detect_weather_conflicts_thresholds_and_dates() -> None:
    itinerary = _sample_itinerary()
    forecast = [
        {"date": "2026-12-21", "precip_prob": 30, "temp_max": 12, "temp_min": 5, "day_weather": "Cloudy"},
        {"date": "2026-12-22", "precip_prob": 60, "temp_max": 10, "temp_min": 4, "day_weather": "Moderate rain"},
    ]
    conflicts = weather_service.detect_weather_conflicts(itinerary, forecast)
    assert len(conflicts) == 1
    assert conflicts[0]["day_index"] == 2
    assert conflicts[0]["alert_type"] == "rain"
    assert conflicts[0]["precip_prob"] == 60
    assert [s["stop_index"] for s in conflicts[0]["affected_stops"]] == [0, 2]

    heat_conflicts = weather_service.detect_weather_conflicts(
        itinerary,
        [{"date": "2026-12-21", "precip_prob": 5, "temp_max": 37, "temp_min": 22}],
    )
    assert heat_conflicts[0]["alert_type"] == "extreme_heat"

    cold_conflicts = weather_service.detect_weather_conflicts(
        itinerary,
        [{"date": "2026-12-21", "precip_prob": 5, "temp_max": 4, "temp_min": -2}],
    )
    assert cold_conflicts[0]["alert_type"] == "extreme_cold"

    storm_conflicts = weather_service.detect_weather_conflicts(
        itinerary,
        [{"date": "2026-12-21", "weather_code": 95, "precip_prob": 20, "temp_max": 20, "temp_min": 12}],
    )
    assert storm_conflicts[0]["alert_type"] == "storm"

    mismatched = weather_service.detect_weather_conflicts(
        itinerary,
        [{"date": "2026-12-30", "precip_prob": 90, "temp_max": 10, "temp_min": 5}],
    )
    assert mismatched == []

    indoor_only = _sample_itinerary()
    indoor_only.days[1].spots = [SpotItem(name="National Museum", kind="sightseeing")]
    assert weather_service.detect_weather_conflicts(indoor_only, forecast) == []


def test_weather_forecast_and_conflicts_endpoints(
    client: TestClient,
    loopback_weather_and_places: str,
) -> None:
    _ = loopback_weather_and_places
    wx_resp = client.get("/weather/forecast?city=Krakow")
    assert wx_resp.status_code == 200
    wx_data = wx_resp.json()
    assert wx_data["days"][0]["precip_prob"] == 30
    assert wx_data["days"][1]["precip_prob"] == 80
    assert wx_data["days"][2]["temp_max"] == 37.0
    assert wx_data["days"][2]["temp_min"] == -2.0

    itinerary = _sample_itinerary()
    conflict_resp = client.post(
        "/weather/conflicts",
        json={
            "itinerary": itinerary.model_dump(mode="json"),
            "weather_by_city": {"Krakow": wx_data},
        },
    )
    assert conflict_resp.status_code == 200
    conflicts = conflict_resp.json()["conflicts"]
    assert len(conflicts) == 1
    assert conflicts[0]["day_index"] == 2
    assert conflicts[0]["alert_type"] == "rain"
    assert [stop["stop_index"] for stop in conflicts[0]["affected_stops"]] == [0, 2]


def test_replan_weather_preview_and_selective_apply_flow(
    client: TestClient,
    loopback_weather_and_places: str,
) -> None:
    _ = loopback_weather_and_places
    itinerary = _sample_itinerary("trip_replan_e2e")
    save_itinerary(itinerary)

    preview_resp = client.post(
        f"/trip/{itinerary.trip_id}/replan-weather",
        json={"day_index": 2, "weather_summary": "Moderate rain (80%)", "alert_type": "rain", "precip_prob": 80},
    )
    assert preview_resp.status_code == 200
    preview = preview_resp.json()
    assert preview["trip_id"] == itinerary.trip_id
    assert preview["day_index"] == 2
    swaps = preview["swaps"]
    assert [s["stop_index"] for s in swaps] == [0, 2]
    assert all("park" not in s["suggested_stop"]["name"].lower() for s in swaps)
    assert all(s["updated_transit_minutes"] is not None for s in swaps)

    v1_preview = client.post(
        f"/api/v1/trip/{itinerary.trip_id}/replan-weather",
        json={"day_index": 2, "weather_summary": "Moderate rain (80%)"},
    )
    assert v1_preview.status_code == 200

    unchanged = get_itinerary_by_trip_id(itinerary.trip_id)
    assert unchanged is not None
    assert unchanged.itinerary.days[1].spots[0].name == "Central Park"
    assert unchanged.itinerary.days[1].spots[2].name == "Sunset Viewpoint"

    apply_resp = client.post(
        f"/trip/{itinerary.trip_id}/apply-weather-swaps",
        json={
            "day_index": 2,
            "swaps": [swaps[0]],
            "persist": True,
        },
    )
    assert apply_resp.status_code == 200
    updated = apply_resp.json()
    assert updated["days"][1]["spots"][0]["name"] == swaps[0]["suggested_stop"]["name"]
    assert updated["days"][1]["spots"][0]["start_time"] == "09:30"
    assert updated["days"][1]["spots"][1]["name"] == "National Museum"
    assert updated["days"][1]["spots"][2]["name"] == "Sunset Viewpoint"
    assert updated["days"][1]["spots"][3]["kind"] == "transit"
    assert updated["estimated_budget"] == updated["budget_breakdown"]["total"]

    persisted = get_itinerary_by_trip_id(itinerary.trip_id)
    assert persisted is not None
    assert persisted.itinerary.days[1].spots[0].name == swaps[0]["suggested_stop"]["name"]
    assert persisted.itinerary.days[1].spots[2].name == "Sunset Viewpoint"


def test_replan_weather_ownership_and_missing_resources(
    client: TestClient,
    loopback_weather_and_places: str,
) -> None:
    _ = loopback_weather_and_places
    owner_itinerary = _sample_itinerary("trip_owned_wx")
    save_itinerary(owner_itinerary, user_id="user_owner")

    other_token = create_access_token(
        AuthUserProfile(user_id="user_other", email="other@example.com", name="Other", provider="google")
    )
    headers = {"Authorization": f"Bearer {other_token}"}

    forbidden_preview = client.post(
        f"/trip/{owner_itinerary.trip_id}/replan-weather",
        json={"day_index": 2},
        headers=headers,
    )
    assert forbidden_preview.status_code == 403

    forbidden_apply = client.post(
        f"/trip/{owner_itinerary.trip_id}/apply-weather-swaps",
        json={"day_index": 2, "swaps": []},
        headers=headers,
    )
    assert forbidden_apply.status_code == 403

    missing_trip = client.post("/trip/nonexistent_trip/replan-weather", json={"day_index": 1})
    assert missing_trip.status_code == 404

    missing_day = client.post(
        f"/trip/{owner_itinerary.trip_id}/replan-weather",
        json={"day_index": 9},
    )
    assert missing_day.status_code == 404
