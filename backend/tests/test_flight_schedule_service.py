from __future__ import annotations

from datetime import date
import json

import httpx

from app.agents.leg_hydration import hydrate_intercity_legs, record_verified_route
from app.agents.parsers import (
    AgentDayDraft,
    AgentIntercityLegDraft,
    AgentPlannerDraft,
    AgentSpotDraft,
)
from app.schemas.trip import (
    BudgetBreakdown,
    DayPlan,
    Itinerary,
    SpotItem,
    TravelLeg,
    TripDetailResponse,
    TripRequest,
)
from app.services.export_service import (
    _format_leg_schedule_suffix,
    itinerary_to_markdown,
    itinerary_to_pdf_bytes,
)
import app.services.flight_schedule_service as flight_schedule_service


class _FakeResponse:
    def __init__(self, payload: dict):
        self._payload = payload

    def raise_for_status(self) -> None:
        return None

    def json(self) -> dict:
        return self._payload


def test_resolve_serpapi_location_id_kgmid_airports_fallback_and_cache(monkeypatch) -> None:
    flight_schedule_service.clear_local_flight_cache()
    mem_cache: dict[str, object] = {}
    ttl_records: dict[str, int] = {}
    calls: list[dict[str, object]] = []

    monkeypatch.setattr(flight_schedule_service, "get_cached_json", lambda k: mem_cache.get(k))

    def _set_cache(key: str, value: object, expire_seconds: int = 0) -> None:
        mem_cache[key] = value
        ttl_records[key] = expire_seconds

    monkeypatch.setattr(flight_schedule_service, "set_cached_json", _set_cache)

    class _FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str, params: dict | None = None):
            req_params = dict(params or {})
            calls.append(req_params)
            q = str(req_params.get("q") or "").lower()
            if "ouarzazate" in q:
                return _FakeResponse({"suggestions": [{"name": "Ouarzazate", "id": "/m/0ouarz"}]})
            return _FakeResponse(
                {
                    "suggestions": [
                        {"name": "Timbuktu Area", "airports": [{"id": "TOM", "name": "Timbuktu Airport"}]}
                    ]
                }
            )

    monkeypatch.setattr(flight_schedule_service.httpx, "Client", _FakeClient)

    assert flight_schedule_service.resolve_serpapi_location_id("Warsaw -> Miami", "key-1") == "WAW"
    assert flight_schedule_service.resolve_serpapi_location_id("Miami", "key-1") == "MIA"
    assert flight_schedule_service.resolve_serpapi_location_id("New York", "key-1") == "JFK,EWR,LGA"
    assert len(calls) == 0

    ouarzazate_id = flight_schedule_service.resolve_serpapi_location_id("Ouarzazate", "key-1")
    timbuktu_id = flight_schedule_service.resolve_serpapi_location_id("Timbuktu", "key-1")
    assert ouarzazate_id == "/m/0ouarz"
    assert timbuktu_id == "TOM"
    assert len(calls) == 2
    assert ttl_records["serpapi:loc:v1:ouarzazate"] == 86400 * 30

    cached_id = flight_schedule_service.resolve_serpapi_location_id("  ouarzazate ", "key-1")
    assert cached_id == "/m/0ouarz"
    assert len(calls) == 2


def test_fetch_serpapi_flights_direct_connecting_overnight_and_cache(monkeypatch) -> None:
    flight_schedule_service.clear_local_flight_cache()
    mem_cache: dict[str, object] = {}
    ttl_records: dict[str, int] = {}
    http_calls: list[dict[str, object]] = []

    monkeypatch.setattr(flight_schedule_service, "get_cached_json", lambda k: mem_cache.get(k))

    def _set_cache(key: str, value: object, expire_seconds: int = 0) -> None:
        mem_cache[key] = value
        ttl_records[key] = expire_seconds

    monkeypatch.setattr(flight_schedule_service, "set_cached_json", _set_cache)

    class _FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str, params: dict | None = None):
            req_params = dict(params or {})
            http_calls.append(req_params)
            assert req_params.get("engine") == "google_flights"
            assert req_params.get("departure_id") == "WAW"
            assert req_params.get("arrival_id") == "MIA"
            return _FakeResponse(
                {
                    "search_metadata": {
                        "google_flights_url": "https://www.google.com/travel/flights?hl=en&curr=USD&tfs=WAWMIA",
                    },
                    "best_flights": [
                        {
                            "total_duration": 635,
                            "price": 640,
                            "booking_token": "tok-lo29",
                            "flights": [
                                {
                                    "airline": "LOT Polish Airlines",
                                    "flight_number": "LO 29",
                                    "departure_airport": {"id": "WAW", "time": "2026-07-01 16:40"},
                                    "arrival_airport": {"id": "MIA", "time": "2026-07-01 21:15"},
                                }
                            ],
                        }
                    ],
                    "other_flights": [
                        {
                            "total_duration": 845,
                            "price": 590,
                            "booking_token": "tok-conn",
                            "flights": [
                                {
                                    "airline": "LOT Polish Airlines",
                                    "flight_number": "LO 3",
                                    "departure_airport": {"id": "WAW", "time": "2026-07-01 19:00"},
                                    "arrival_airport": {"id": "ORD", "time": "2026-07-01 22:00"},
                                },
                                {
                                    "airline": "United",
                                    "flight_number": "UA 120",
                                    "departure_airport": {"id": "ORD", "time": "2026-07-01 23:30"},
                                    "arrival_airport": {"id": "MIA", "time": "2026-07-02 03:05"},
                                },
                            ],
                        }
                    ],
                }
            )

    monkeypatch.setattr(flight_schedule_service.httpx, "Client", _FakeClient)

    options, search_url = flight_schedule_service.fetch_serpapi_flights(
        from_city="Warsaw",
        to_city="Miami",
        departure_date="2026-07-01",
        api_key="live-key",
    )
    assert len(http_calls) == 1
    assert search_url == "https://www.google.com/travel/flights?hl=en&curr=USD&tfs=WAWMIA"
    assert len(options) == 2

    direct = options[0]
    assert direct["carrier"] == "LOT Polish Airlines"
    assert direct["service_number"] == "LO 29"
    assert direct["flight_numbers"] == ["LO 29"]
    assert direct["stops"] == 0
    assert direct["arrival_day_offset"] == 0
    assert direct["booking_token"] == "tok-lo29"
    assert direct["booking_url"] == search_url
    assert direct["is_estimated"] is False

    connecting = options[1]
    assert connecting["carrier"] == "LOT Polish Airlines / United"
    assert connecting["service_number"] == "LO 3 / UA 120"
    assert connecting["flight_numbers"] == ["LO 3", "UA 120"]
    assert connecting["stops"] == 1
    assert connecting["departure_hub"] == "WAW"
    assert connecting["arrival_hub"] == "MIA"
    assert connecting["departure_time"] == "19:00"
    assert connecting["arrival_time"] == "03:05"
    assert connecting["arrival_day_offset"] == 1

    assert (
        ttl_records["flights:v1:WAW:MIA:2026-07-01"]
        == flight_schedule_service.REDIS_FLIGHT_TTL_SECONDS
    )

    # Alias city names share the same normalized IATA cache key with 0 extra HTTP requests.
    cached_opts, cached_url = flight_schedule_service.fetch_serpapi_flights(
        from_city="Warszawa",
        to_city="Miami, FL",
        departure_date="2026-07-01",
        api_key="live-key",
    )
    assert len(http_calls) == 1
    assert len(cached_opts) == 2
    assert cached_url == search_url


def test_local_in_memory_ttl_cache_fallback_when_redis_disabled(monkeypatch) -> None:
    flight_schedule_service.clear_local_flight_cache()
    http_calls: list[dict[str, object]] = []

    monkeypatch.setattr(flight_schedule_service, "get_cached_json", lambda k: None)
    monkeypatch.setattr(flight_schedule_service, "set_cached_json", lambda k, v, expire_seconds=0: None)
    monkeypatch.setattr(flight_schedule_service, "FLIGHT_LOCAL_CACHE_ENABLED", True)

    class _FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str, params: dict | None = None):
            http_calls.append(dict(params or {}))
            return _FakeResponse(
                {
                    "search_metadata": {"google_flights_url": "https://www.google.com/travel/flights?tfs=local"},
                    "best_flights": [
                        {
                            "total_duration": 620,
                            "price": 610,
                            "flights": [
                                {
                                    "airline": "LOT Polish Airlines",
                                    "flight_number": "LO 29",
                                    "departure_airport": {"id": "WAW", "time": "2026-08-10 16:40"},
                                    "arrival_airport": {"id": "MIA", "time": "2026-08-10 21:00"},
                                }
                            ],
                        }
                    ],
                }
            )

    monkeypatch.setattr(flight_schedule_service.httpx, "Client", _FakeClient)

    opts1, url1 = flight_schedule_service.fetch_serpapi_flights(
        "Warsaw", "Miami", "2026-08-10", api_key="live-key"
    )
    assert len(opts1) == 1
    assert url1 == "https://www.google.com/travel/flights?tfs=local"
    assert len(http_calls) == 1

    opts2, _ = flight_schedule_service.fetch_serpapi_flights(
        "Warszawa", "Miami, FL", "2026-08-10", api_key="live-key"
    )
    assert len(opts2) == 1
    assert len(http_calls) == 1

    monkeypatch.setattr(flight_schedule_service, "FLIGHT_LOCAL_CACHE_ENABLED", False)
    opts3, _ = flight_schedule_service.fetch_serpapi_flights(
        "Warsaw", "Miami", "2026-08-10", api_key="live-key"
    )
    assert len(opts3) == 1
    assert len(http_calls) == 2


def test_http_429_quota_exhaustion_falls_back_to_estimated_route(monkeypatch) -> None:
    import app.services.intercity_service as intercity_service

    flight_schedule_service.clear_local_flight_cache()
    monkeypatch.setattr(flight_schedule_service, "get_cached_json", lambda k: None)
    monkeypatch.setattr(flight_schedule_service, "set_cached_json", lambda k, v, expire_seconds=0: None)
    monkeypatch.setattr(flight_schedule_service, "FLIGHT_LOCAL_CACHE_ENABLED", False)
    monkeypatch.setattr(flight_schedule_service, "SERPAPI_API_KEY", "quota-key")
    monkeypatch.setattr(
        intercity_service,
        "geocode_city_global",
        lambda city: (
            {"city": "Warsaw", "country": "Poland", "country_code": "pl", "latitude": 52.23, "longitude": 21.01}
            if "warsaw" in city.lower()
            else {"city": "Miami", "country": "United States", "country_code": "us", "latitude": 25.76, "longitude": -80.19}
        ),
    )

    class _QuotaClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str, params: dict | None = None):
            req = httpx.Request("GET", url)
            resp = httpx.Response(429, request=req)
            raise httpx.HTTPStatusError("429 Too Many Requests", request=req, response=resp)

    monkeypatch.setattr(flight_schedule_service.httpx, "Client", _QuotaClient)

    res = intercity_service.estimate_intercity_route(
        "Warsaw",
        "Miami",
        preferred_mode="flight",
        departure_date="2026-09-01",
    )
    assert res["is_estimated"] is True
    assert res["scheduled_options"] == []
    assert "2026-09-01" in res["booking_url"]


def test_lookup_live_flight_schedule_without_key_and_estimated_window(monkeypatch) -> None:
    monkeypatch.setattr(flight_schedule_service, "SERPAPI_API_KEY", "")
    options, url = flight_schedule_service.lookup_live_flight_schedule(
        "Warsaw", "Miami", "2026-07-01"
    )
    assert options == []
    assert url is None

    window = flight_schedule_service.suggest_estimated_window("flight", 10.5)
    assert window["is_estimated"] is True
    assert window["service_number"] is None
    assert window["flight_numbers"] == []
    assert window["carrier"] is None
    assert window["suggested_departure_window"] == "09:00-11:00"


def test_hydrate_intercity_legs_binds_serpapi_strips_hallucinated_and_preserves_user_hint() -> None:
    serpapi_url = "https://www.google.com/travel/flights?hl=en&tfs=WAWMIA"
    verified_routes: dict[tuple[str, str], dict] = {}

    record_verified_route(
        verified_routes,
        {"from_city": "Warsaw", "to_city": "Miami"},
        json.dumps(
            {
                "from_city": "Warsaw",
                "to_city": "Miami",
                "estimated_distance_km": 8500.0,
                "booking_url": serpapi_url,
                "scheduled_options": [
                    {
                        "carrier": "LOT Polish Airlines",
                        "service_number": "LO 29",
                        "flight_numbers": ["LO 29"],
                        "departure_hub": "WAW",
                        "arrival_hub": "MIA",
                        "departure_time": "16:40",
                        "arrival_time": "21:15",
                        "arrival_day_offset": 0,
                        "estimated_duration_hours": 10.6,
                        "stops": 0,
                        "cost_per_person_usd": 640.0,
                        "booking_token": "tok-lo29",
                        "booking_url": serpapi_url,
                        "is_estimated": False,
                    },
                    {
                        "carrier": "LOT Polish Airlines / United",
                        "service_number": "LO 3 / UA 120",
                        "flight_numbers": ["LO 3", "UA 120"],
                        "departure_hub": "WAW",
                        "arrival_hub": "MIA",
                        "departure_time": "19:00",
                        "arrival_time": "03:05",
                        "arrival_day_offset": 1,
                        "estimated_duration_hours": 14.1,
                        "stops": 1,
                        "cost_per_person_usd": 590.0,
                        "booking_token": "tok-conn",
                        "booking_url": serpapi_url,
                        "is_estimated": False,
                    },
                ],
            }
        ),
    )

    fallback_url = "https://www.google.com/travel/flights?q=Flights+from+Miami+to+Los+Angeles"
    record_verified_route(
        verified_routes,
        {"from_city": "Miami", "to_city": "Los Angeles"},
        json.dumps(
            {
                "from_city": "Miami",
                "to_city": "Los Angeles",
                "estimated_distance_km": 3760.0,
                "estimated_duration_hours": 5.5,
                "booking_url": fallback_url,
                "scheduled_options": [],
            }
        ),
    )

    draft = AgentPlannerDraft(
        summary="Test multi-leg hydration.",
        intercity_legs=[
            AgentIntercityLegDraft(
                from_city="Warsaw",
                to_city="Miami",
                mode="flight",
                departure_day=1,
                cost_per_person=100.0,
            ),
            AgentIntercityLegDraft(
                from_city="Miami",
                to_city="Los Angeles",
                mode="flight",
                departure_day=4,
                carrier="FakeAir",
                service_number="FA 999",
                flight_numbers=["FA 999"],
                stops=0,
                is_estimated=False,
                cost_per_person=250.0,
            ),
        ],
        days=[
            AgentDayDraft(
                day_index=1,
                city="Miami",
                theme="Arrival",
                spots=[
                    AgentSpotDraft(
                        name="Miami Beach",
                        start_time="10:00",
                        end_time="12:00",
                        description="Walk beach.",
                    )
                ],
                meals=[],
                daily_note="Arrival day.",
            )
        ],
    )

    hydrated = hydrate_intercity_legs(draft, verified_routes, request=None)

    leg_waw_mia = hydrated.intercity_legs[0]
    assert leg_waw_mia.carrier == "LOT Polish Airlines"
    assert leg_waw_mia.service_number == "LO 29"
    assert leg_waw_mia.flight_numbers == ["LO 29"]
    assert leg_waw_mia.stops == 0
    assert leg_waw_mia.departure_hub == "WAW"
    assert leg_waw_mia.arrival_hub == "MIA"
    assert leg_waw_mia.departure_time == "16:40"
    assert leg_waw_mia.arrival_time == "21:15"
    assert leg_waw_mia.is_estimated is False
    assert leg_waw_mia.booking_url == serpapi_url
    assert leg_waw_mia.booking_token == "tok-lo29"
    assert leg_waw_mia.cost_per_person == 640.0

    # Hallucinated FA 999 stripped when scheduled_options is empty and no user hint exists
    leg_mia_lax = hydrated.intercity_legs[1]
    assert leg_mia_lax.carrier is None
    assert leg_mia_lax.service_number is None
    assert leg_mia_lax.flight_numbers == []
    assert leg_mia_lax.stops is None
    assert leg_mia_lax.booking_token is None
    assert leg_mia_lax.is_estimated is True
    assert leg_mia_lax.booking_url == fallback_url

    # Option #2 matching by connecting segment code
    draft_opt2 = AgentPlannerDraft(
        summary="Connecting match.",
        intercity_legs=[
            AgentIntercityLegDraft(
                from_city="Warsaw",
                to_city="Miami",
                mode="flight",
                departure_day=1,
                service_number="UA 120",
            )
        ],
        days=[
            AgentDayDraft(
                day_index=1,
                city="Miami",
                theme="Arrival",
                spots=[
                    AgentSpotDraft(
                        name="Wynwood",
                        start_time="14:00",
                        end_time="16:00",
                        description="Art walk.",
                    )
                ],
                meals=[],
                daily_note="Art walk day.",
            )
        ],
    )
    hydrate_intercity_legs(draft_opt2, verified_routes, request=None)
    assert draft_opt2.intercity_legs[0].flight_numbers == ["LO 3", "UA 120"]
    assert draft_opt2.intercity_legs[0].stops == 1
    assert draft_opt2.intercity_legs[0].carrier == "LOT Polish Airlines / United"

    # User explicit outbound_transit_hint is preserved even when SerpApi returns unrelated flights or empty
    user_req = TripRequest(
        origin="Warsaw",
        destination="Miami",
        start_date=date(2026, 7, 1),
        end_date=date(2026, 7, 3),
        travelers=2,
        budget=3000,
        outbound_transit_hint="CA998 19:00->01:00+1",
    )
    draft_user = AgentPlannerDraft(
        summary="User booked flight preserved.",
        intercity_legs=[
            AgentIntercityLegDraft(
                from_city="Warsaw",
                to_city="Miami",
                mode="flight",
                departure_day=1,
                carrier="Air China",
                service_number="CA998",
                departure_time="19:00",
                arrival_time="01:00",
                arrival_day_offset=1,
                is_estimated=False,
                cost_per_person=700.0,
            )
        ],
        days=[
            AgentDayDraft(
                day_index=1,
                city="Miami",
                theme="Flight",
                spots=[
                    AgentSpotDraft(
                        name="Flight CA998",
                        kind="transit",
                        is_estimated=False,
                        start_time="19:00",
                        end_time="01:00",
                        description="Overnight flight.",
                    )
                ],
                meals=[],
                daily_note="Overnight transit.",
            )
        ],
    )
    hydrate_intercity_legs(draft_user, verified_routes, request=user_req)
    assert draft_user.intercity_legs[0].service_number == "CA998"
    assert draft_user.intercity_legs[0].flight_numbers == ["CA998"]
    assert draft_user.intercity_legs[0].is_estimated is False
    assert draft_user.intercity_legs[0].booking_url == serpapi_url


def test_export_markdown_and_pdf_include_airline_flight_numbers_and_stops() -> None:
    leg_direct = TravelLeg(
        from_city="Warsaw",
        to_city="Miami",
        mode="flight",
        departure_day=1,
        departure_date=date(2026, 7, 1),
        carrier="LOT Polish Airlines",
        service_number="LO 29",
        flight_numbers=["LO 29"],
        departure_hub="WAW",
        arrival_hub="MIA",
        departure_time="16:40",
        arrival_time="21:15",
        arrival_day_offset=0,
        stops=0,
        is_estimated=False,
        estimated_duration_hours=10.6,
        estimated_cost=1280.0,
        booking_url="https://www.google.com/travel/flights?tfs=WAWMIA",
    )
    leg_connecting = TravelLeg(
        from_city="Miami",
        to_city="Warsaw",
        mode="flight",
        departure_day=4,
        departure_date=date(2026, 7, 4),
        carrier="LOT Polish Airlines / United",
        service_number="LO 3 / UA 120",
        flight_numbers=["LO 3", "UA 120"],
        departure_hub="MIA",
        arrival_hub="WAW",
        departure_time="18:00",
        arrival_time="11:20",
        arrival_day_offset=1,
        stops=1,
        is_estimated=False,
        estimated_duration_hours=13.3,
        estimated_cost=1180.0,
    )
    itinerary = Itinerary(
        trip_id="trip-exp-1",
        destination="Miami",
        summary="Warsaw to Miami export check.",
        intercity_legs=[leg_direct, leg_connecting],
        days=[
            DayPlan(
                day_index=1,
                date=date(2026, 7, 1),
                city="Miami",
                theme="Arrival",
                spots=[SpotItem(name="South Beach")],
            )
        ],
        estimated_budget=2500.0,
        budget_breakdown=BudgetBreakdown(transport=2460.0, tickets=40.0, total=2500.0),
    )
    detail = TripDetailResponse(trip_id=itinerary.trip_id, itinerary=itinerary)

    direct_suffix = _format_leg_schedule_suffix(leg_direct)
    assert "LOT Polish Airlines (LO 29)" in direct_suffix
    assert "[WAW->MIA]" in direct_suffix
    assert "Direct" in direct_suffix

    conn_suffix = _format_leg_schedule_suffix(leg_connecting)
    assert "LOT Polish Airlines / United (LO 3 / UA 120)" in conn_suffix
    assert "1 stop" in conn_suffix

    md = itinerary_to_markdown(detail, lang="en")
    assert "LOT Polish Airlines (LO 29)" in md
    assert "Direct" in md
    assert "LOT Polish Airlines / United (LO 3 / UA 120)" in md
    assert "1 stop" in md
    assert "https://www.google.com/travel/flights?tfs=WAWMIA" in md

    pdf_bytes = itinerary_to_pdf_bytes(detail, lang="en")
    assert pdf_bytes.startswith(b"%PDF-")
    assert len(pdf_bytes) > 500
