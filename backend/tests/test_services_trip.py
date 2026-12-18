from app.schemas.trip import TripEditRequest, TripRequest
from app.services.trip_service import edit_trip_itinerary, generate_trip_itinerary
import app.services.trip_service as trip_service


def build_trip_request() -> TripRequest:
    return TripRequest(
        destination="Krakow",
        start_date="2026-12-10",
        end_date="2026-12-12",
        travelers=2,
        budget=1200,
        preferences=["old town", "photography", "food"],
        pace="relaxed",
        dietary_preferences=["vegetarian"],
        hotel_level="comfort",
        special_notes="Don't want to get up too early; hope to explore the old town",
    )


def test_generate_trip_itinerary_returns_itinerary_object() -> None:
    itinerary = generate_trip_itinerary(build_trip_request())

    assert itinerary.destination == "Krakow"
    assert itinerary.trip_id.startswith("trip_krakow_")
    assert itinerary.summary != ""
    assert len(itinerary.days) == 3
    assert itinerary.budget_breakdown.total >= 0


def test_generate_trip_itinerary_builds_day_plans_by_date_range() -> None:
    itinerary = generate_trip_itinerary(build_trip_request())

    assert [day.day_index for day in itinerary.days] == [1, 2, 3]


def test_generate_trip_itinerary_keeps_request_preferences_in_summary() -> None:
    itinerary = generate_trip_itinerary(build_trip_request())

    assert "old town" in itinerary.summary
    assert "photography" in itinerary.summary
    assert "food" in itinerary.summary


def test_edit_trip_itinerary_updates_target_day_theme(monkeypatch) -> None:
    monkeypatch.setattr(trip_service, "generate_day_edit_draft", lambda request, target_day: None)
    original_itinerary = generate_trip_itinerary(build_trip_request())

    edit_request = TripEditRequest(
        trip_id=original_itinerary.trip_id,
        current_itinerary=original_itinerary,
        user_instruction="Make day two a bit more relaxed",
        edit_scope="day_2",
        preserve_constraints=["preserve budget structure"],
    )

    updated_itinerary = edit_trip_itinerary(edit_request)

    assert updated_itinerary.days[1].theme.endswith("(adjusted to be more relaxed)")
    assert "Pace adjusted to be more relaxed per user request." in updated_itinerary.days[1].notes


def test_edit_trip_itinerary_can_replace_first_spot_with_free_time(monkeypatch) -> None:
    monkeypatch.setattr(trip_service, "generate_day_edit_draft", lambda request, target_day: None)
    original_itinerary = generate_trip_itinerary(build_trip_request())

    edit_request = TripEditRequest(
        trip_id=original_itinerary.trip_id,
        current_itinerary=original_itinerary,
        user_instruction="Don't schedule any attractions for day two",
        edit_scope="day_2",
        preserve_constraints=[],
    )

    updated_itinerary = edit_trip_itinerary(edit_request)

    assert updated_itinerary.days[1].spots[0].name == "Free activity / Flexible schedule"
    assert "reduced fixed attractions" in updated_itinerary.days[1].spots[0].description


def test_edit_trip_itinerary_can_apply_llm_day_edit(monkeypatch) -> None:
    class FakeDayEditDraft:
        theme = "A more relaxed slow tour of Kazimierz"
        spot_name = "Kazimierz Quarter"
        spot_description = "Better suited for a slow pace of cafes and riverside views."
        meal_name = "Riverside afternoon tea"
        meal_notes = "Relaxed rest."
        daily_note = "Set off in the afternoon and explore Kazimierz slowly."

    monkeypatch.setattr(
        trip_service,
        "generate_day_edit_draft",
        lambda request, target_day: FakeDayEditDraft(),
    )
    original_itinerary = generate_trip_itinerary(build_trip_request())

    edit_request = TripEditRequest(
        trip_id=original_itinerary.trip_id,
        current_itinerary=original_itinerary,
        user_instruction="Make day two a bit more relaxed",
        edit_scope="day_2",
        preserve_constraints=["preserve budget structure"],
    )

    updated_itinerary = edit_trip_itinerary(edit_request)

    assert updated_itinerary.days[1].theme == "A more relaxed slow tour of Kazimierz"
    assert updated_itinerary.days[1].spots[0].name == "Kazimierz Quarter"
    assert updated_itinerary.days[1].meals[0].name == "Riverside afternoon tea"
    assert updated_itinerary.days[1].notes[-1] == "Set off in the afternoon and explore Kazimierz slowly."


def test_generate_trip_itinerary_includes_local_guide_context(monkeypatch) -> None:
    monkeypatch.setattr(
        trip_service,
        "collect_trip_context",
        lambda **kwargs: [
            "[Source: krakow.md | Title: Krakow Old Town]\nExplore Krakow Old Town and Wawel Castle."
        ],
    )

    itinerary = generate_trip_itinerary(build_trip_request())

    joined_notes = "\n".join(itinerary.source_notes)
    joined_spots = "\n".join(day.spots[0].name for day in itinerary.days if day.spots)

    assert len(itinerary.source_notes) >= 2
    assert "Krakow" in joined_notes
    assert "Krakow old town" in joined_spots


def test_free_map_enrichment_populates_spot_and_hotel_coords_from_tool_cache_and_nominatim(
    monkeypatch,
) -> None:
    import app.services.map_service as map_service
    from app.agents.travel_agent import (
        AgentDayDraft,
        AgentMealDraft,
        AgentPlannerDraft,
        AgentSpotDraft,
    )

    draft = AgentPlannerDraft(
        summary="2-day Vienna & Krakow trip.",
        days=[
            AgentDayDraft(
                day_index=1,
                city="Krakow",
                theme="Royal Castle",
                spots=[
                    AgentSpotDraft(
                        name="Wawel Royal Castle (State Rooms)",
                        start_time="09:30",
                        end_time="12:30",
                        description="Historic castle",
                    )
                ],
                meals=[
                    AgentMealDraft(
                        name="Starka",
                        meal_type="dinner",
                        notes="Dinner",
                    )
                ],
                hotel_name="Hotel Polski Pod Białym Orłem",
                daily_note="Arrive and explore",
            ),
            AgentDayDraft(
                day_index=2,
                city="Vienna",
                theme="Belvedere Art",
                spots=[
                    AgentSpotDraft(
                        name="Upper Belvedere Palace & Gardens",
                        start_time="10:00",
                        end_time="13:00",
                        description="Klimt collection",
                    )
                ],
                meals=[
                    AgentMealDraft(
                        name="Figlmüller",
                        meal_type="lunch",
                        notes="Lunch",
                    )
                ],
                hotel_name="Motel One Wien-Staatsoper",
                daily_note="Museum day",
            ),
        ],
    )
    # Tool search already found Wawel Castle in Krakow -> 0 extra HTTP lookups for it
    draft._verified_places_by_city = {
        "krakow": [
            {
                "name": "Wawel Royal Castle",
                "address": "Wawel 5, Krakow",
                "latitude": 50.0540,
                "longitude": 19.9354,
                "poi_id": "osm_wawel",
            }
        ]
    }

    nominatim_calls: list[tuple[str, str]] = []

    def fake_nominatim(query: str, city: str):
        nominatim_calls.append((query, city))
        if "belvedere" in query.lower():
            return {
                "name": "Upper Belvedere",
                "address": "Prinz-Eugen-Straße 27, Wien",
                "latitude": 48.1915,
                "longitude": 16.3809,
                "poi_id": "osm_belvedere",
            }
        if "motel one" in query.lower():
            return {
                "name": "Motel One Wien-Staatsoper",
                "address": "Elisabethstraße 5, Wien",
                "latitude": 48.2022,
                "longitude": 16.3694,
            }
        return None

    monkeypatch.setattr(trip_service, "ENABLE_FREE_MAP_ENRICHMENT", True)
    monkeypatch.setattr(map_service, "_nominatim_lookup_first", fake_nominatim)

    req = TripRequest(
        destination="Krakow → Vienna",
        start_date="2026-12-10",
        end_date="2026-12-11",
        travelers=2,
        budget=1000,
    )
    itinerary = trip_service._assemble_itinerary_from_draft(
        request=req,
        rag_contexts=[],
        llm_draft=draft,
        day_count=2,
    )

    assert itinerary.days[0].spots[0].latitude == 50.0540
    assert itinerary.days[0].spots[0].longitude == 19.9354
    assert itinerary.days[0].spots[0].poi_id == "osm_wawel"
    assert itinerary.days[1].spots[0].latitude == 48.1915
    assert itinerary.days[1].spots[0].longitude == 16.3809
    assert itinerary.days[1].hotel is not None
    assert itinerary.days[1].hotel.latitude == 48.2022
    # Wawel matched from verified_places_by_city without calling Nominatim
    assert all("wawel" not in q.lower() for q, _ in nominatim_calls)


def test_clean_verbose_address_and_nominatim_formatter() -> None:
    from app.agents.tools.places_tool import (
        _format_nominatim_address,
        clean_verbose_address,
    )

    noisy = (
        "Tour Eiffel, 5, Avenue Anatole France, Quartier du Gros-Caillou, "
        "Paris, Île-de-France, Metropolitan France, Paris, 75007, France"
    )
    cleaned = clean_verbose_address(noisy, venue_name="Tour Eiffel")
    assert cleaned is not None
    assert not cleaned.startswith("Tour Eiffel")
    assert "Metropolitan France" not in cleaned
    assert "5, Avenue Anatole France" in cleaned
    assert cleaned.count("Paris") == 1

    item = {
        "display_name": noisy,
        "address": {
            "house_number": "5",
            "road": "Avenue Anatole France",
            "city": "Paris",
            "postcode": "75007",
            "country": "France",
        },
    }
    formatted = _format_nominatim_address(item, venue_name="Tour Eiffel")
    assert formatted == "5 Avenue Anatole France, 75007 Paris, France"


def test_assemble_multi_spot_multi_meal_draft_and_departure_hotel_omission(
    monkeypatch,
) -> None:
    from app.agents.travel_agent import (
        AgentDayDraft,
        AgentMealDraft,
        AgentPlannerDraft,
        AgentSpotDraft,
        _compute_draft_group_cost,
    )

    monkeypatch.setattr(trip_service, "ENABLE_FREE_MAP_ENRICHMENT", False)

    draft = AgentPlannerDraft(
        summary="2-day Paris -> Warsaw return trip.",
        days=[
            AgentDayDraft(
                day_index=1,
                city="Paris",
                theme="Left Bank Icons",
                spots=[
                    AgentSpotDraft(
                        name="Eiffel Tower",
                        start_time="09:00",
                        end_time="11:30",
                        description="Morning ascent.",
                        ticket_cost_per_person=30.0,
                    ),
                    AgentSpotDraft(
                        name="Louvre Museum",
                        start_time="14:00",
                        end_time="17:00",
                        description="Afternoon wings.",
                        ticket_cost_per_person=20.0,
                    ),
                    AgentSpotDraft(
                        name="Seine River Cruise",
                        start_time="19:30",
                        end_time="21:00",
                        description="Evening sunset boat.",
                        ticket_cost_per_person=0.0,
                    ),
                ],
                meals=[
                    AgentMealDraft(
                        name="Cafe de Flore",
                        meal_type="lunch",
                        notes="Classic terrace lunch.",
                        cost_per_person=25.0,
                    ),
                    AgentMealDraft(
                        name="Bistro Paul Bert",
                        meal_type="dinner",
                        notes="Steak frites dinner.",
                        cost_per_person=45.0,
                    ),
                ],
                hotel_name="Hotel Le Six",
                hotel_cost_per_night=200.0,
                transport_mode="metro",
                transport_cost_per_person=6.0,
                daily_note="Pace out the walking.",
            ),
            AgentDayDraft(
                day_index=2,
                city="Paris",
                theme="Departure Morning",
                spots=[
                    AgentSpotDraft(
                        name="Jardin du Luxembourg",
                        start_time="09:30",
                        end_time="11:30",
                        description="Relaxed morning stroll before CDG flight.",
                        ticket_cost_per_person=0.0,
                    )
                ],
                meals=[
                    AgentMealDraft(
                        name="La Palette",
                        meal_type="lunch",
                        notes="Light lunch before airport.",
                        cost_per_person=22.0,
                    )
                ],
                hotel_name=None,
                hotel_cost_per_night=0.0,
                transport_mode="taxi",
                transport_cost_per_person=30.0,
                daily_note="Head to CDG 3 hours early.",
            ),
        ],
    )

    # 2 travelers, 1 room:
    # Tickets: 2 * (30 + 20 + 0 + 0) = 100
    # Meals: 2 * (25 + 45 + 22) = 184
    # Hotel: 200
    # Transport: 2 * (6 + 30) = 72
    # Total: 556
    cost_summary = _compute_draft_group_cost(draft, travelers=2)
    assert cost_summary["tickets"] == 100.0
    assert cost_summary["meals"] == 184.0
    assert cost_summary["hotels"] == 200.0
    assert cost_summary["local_transport"] == 72.0
    assert cost_summary["total"] == 556.0

    req = TripRequest(
        origin="Warsaw",
        destination="Paris",
        return_to_origin=True,
        start_date="2026-12-10",
        end_date="2026-12-11",
        travelers=2,
        budget=1200,
    )
    itinerary = trip_service._assemble_itinerary_from_draft(
        request=req,
        rag_contexts=[],
        llm_draft=draft,
        day_count=2,
    )

    assert len(itinerary.days[0].spots) == 3
    assert itinerary.days[0].spots[0].start_time == "09:00"
    assert itinerary.days[0].spots[2].end_time == "21:00"
    assert itinerary.days[0].spots[0].estimated_cost == 60.0
    assert len(itinerary.days[0].meals) == 2
    assert itinerary.days[0].hotel is not None
    assert itinerary.days[0].hotel.name == "Hotel Le Six"
    assert itinerary.days[1].hotel is None
    assert itinerary.budget_breakdown.tickets == 100.0
    assert itinerary.budget_breakdown.meals == 184.0
    assert itinerary.budget_breakdown.hotel == 200.0
    local_transport_sum = sum(
        t.estimated_cost for d in itinerary.days for t in d.transport
    )
    intercity_sum = sum(leg.estimated_cost for leg in itinerary.intercity_legs)
    assert local_transport_sum == 72.0
    assert itinerary.budget_breakdown.transport == local_transport_sum + intercity_sum


def test_agent_day_draft_schema_omits_min_max_items_and_fallback_sends_schema() -> None:
    from langchain_core.messages import AIMessage, HumanMessage

    from app.agents.travel_agent import (
        AgentDayDraft,
        AgentPlannerDraft,
        _invoke_structured,
    )

    schema = AgentDayDraft.model_json_schema()
    spots_schema = schema["properties"]["spots"]
    meals_schema = schema["properties"]["meals"]
    assert "spots" in schema["required"]
    assert "meals" in schema["required"]
    assert "minItems" not in spots_schema
    assert "maxItems" not in spots_schema
    assert "minItems" not in meals_schema
    assert "maxItems" not in meals_schema

    seen_messages: list[list] = []

    class FakeFallbackLLM:
        def with_structured_output(self, schema_cls, include_raw=True):
            raise RuntimeError("Vertex schema compiler rejected field")

        def invoke(self, messages):
            seen_messages.append(messages)
            payload = {
                "summary": "1-day Paris trip",
                "tips": [],
                "packing_tips": [],
                "intercity_legs": [],
                "days": [
                    {
                        "day_index": 1,
                        "city": "Paris",
                        "theme": "Seine Landmarks",
                        "spots": [
                            {
                                "name": "Louvre Museum",
                                "start_time": "09:30",
                                "end_time": "12:00",
                                "description": "Explore the Richelieu wing.",
                                "ticket_cost_per_person": 22.0,
                            }
                        ],
                        "meals": [
                            {
                                "name": "Cafe Marly",
                                "meal_type": "lunch",
                                "notes": "Terrace overlooking the pyramid.",
                                "cost_per_person": 28.0,
                            }
                        ],
                        "hotel_name": "Hotel Le Six",
                        "hotel_cost_per_night": 210.0,
                        "transport_mode": "metro",
                        "transport_cost_per_person": 5.0,
                        "daily_note": "Book Louvre timed entry.",
                    }
                ],
            }
            return AIMessage(content=json.dumps(payload))

    import json

    result = _invoke_structured(
        FakeFallbackLLM(),
        AgentPlannerDraft,
        [HumanMessage(content="Plan 1 day in Paris.")],
        step_name="draft_test",
    )
    assert result is not None
    assert len(result.days) == 1
    assert result.days[0].spots[0].name == "Louvre Museum"
    assert len(seen_messages) == 1
    assert "AgentPlannerDraft" in seen_messages[0][-1].content
    assert "properties" in seen_messages[0][-1].content


def test_repair_empty_days_populates_missing_spots_and_meals() -> None:
    import json

    from langchain_core.messages import AIMessage, HumanMessage

    from app.agents.travel_agent import (
        AgentDayDraft,
        AgentMealDraft,
        AgentPlannerDraft,
        AgentSpotDraft,
        _repair_empty_days_if_needed,
    )

    incomplete = AgentPlannerDraft(
        summary="2-day Barcelona trip",
        days=[
            AgentDayDraft(
                day_index=1,
                city="Barcelona",
                theme="Arrival & Eixample",
                spots=[],
                meals=[],
                daily_note="Light arrival.",
            ),
            AgentDayDraft(
                day_index=2,
                city="Barcelona",
                theme="Gaudí Highlights",
                spots=[
                    AgentSpotDraft(
                        name="Sagrada Família",
                        start_time="09:30",
                        end_time="11:30",
                        description="Morning basilica visit.",
                    )
                ],
                meals=[
                    AgentMealDraft(
                        name="Cervecería Catalana",
                        meal_type="lunch",
                        notes="Tapas lunch.",
                    )
                ],
                daily_note="Explore Eixample.",
            ),
        ],
    )

    class FakeRepairLLM:
        def with_structured_output(self, schema_cls, include_raw=True):
            raise RuntimeError("Force JSON fallback")

        def invoke(self, messages):
            repaired_payload = incomplete.model_dump(mode="json")
            repaired_payload["days"][0]["spots"] = [
                {
                    "name": "Passeig de Gràcia",
                    "start_time": "17:00",
                    "end_time": "19:00",
                    "description": "Evening modernist architecture stroll.",
                    "ticket_cost_per_person": 0.0,
                }
            ]
            repaired_payload["days"][0]["meals"] = [
                {
                    "name": "El Nacional",
                    "meal_type": "dinner",
                    "notes": "Catalan tapas dinner.",
                    "cost_per_person": 32.0,
                }
            ]
            return AIMessage(content=json.dumps(repaired_payload))

    repaired = _repair_empty_days_if_needed(
        FakeRepairLLM(),
        incomplete,
        [HumanMessage(content="Plan 2 days in Barcelona.")],
        day_count=2,
        target_lang_name="English",
        target_lang="en",
    )
    assert len(repaired.days[0].spots) == 1
    assert repaired.days[0].spots[0].name == "Passeig de Gràcia"
    assert len(repaired.days[0].meals) == 1
    assert repaired.days[0].meals[0].name == "El Nacional"


def test_free_map_enrichment_populates_restaurant_meal_coordinates(
    monkeypatch,
) -> None:
    import app.services.map_service as map_service
    from app.schemas.trip import BudgetBreakdown, DayPlan, Itinerary, MealItem, SpotItem

    def fake_nominatim(query: str, city: str):
        if "cafe marly" in query.lower():
            return {
                "name": "Cafe Marly",
                "address": "93 Rue de Rivoli, 75001 Paris, Metropolitan France, France",
                "latitude": 48.8622,
                "longitude": 2.3361,
            }
        return None

    monkeypatch.setattr(map_service, "_nominatim_lookup_first", fake_nominatim)

    itinerary = Itinerary(
        trip_id="t-meal-map",
        destination="Paris",
        destinations=["Paris"],
        summary="Food & art day",
        budget_breakdown=BudgetBreakdown(meals=55.0, total=55.0),
        days=[
            DayPlan(
                day_index=1,
                date="2026-12-10",
                city="Paris",
                theme="Louvre & Bistro",
                spots=[
                    SpotItem(
                        name="Louvre Museum",
                        latitude=48.8606,
                        longitude=2.3376,
                    )
                ],
                meals=[
                    MealItem(
                        name="Cafe Marly",
                        meal_type="lunch",
                        estimated_cost=55.0,
                        notes="Pyramids view",
                    )
                ],
            )
        ],
    )

    enriched = map_service.enrich_itinerary_with_free_map_data(itinerary)
    meal = enriched.days[0].meals[0]
    assert meal.latitude == 48.8622
    assert meal.longitude == 2.3361
    assert meal.address == "93 Rue de Rivoli, 75001 Paris, France"


def test_plan_intercity_route_with_departure_date_and_serpapi_cache(
    monkeypatch,
) -> None:
    import json

    import app.services.flight_schedule_service as flight_schedule_service
    import app.services.intercity_service as intercity_service
    from app.agents.tools.intercity_tool import plan_intercity_route

    monkeypatch.setattr(flight_schedule_service, "SERPAPI_API_KEY", "")
    monkeypatch.setattr(
        intercity_service,
        "geocode_city_global",
        lambda city: (
            {"city": "Warsaw", "country": "Poland", "country_code": "pl", "latitude": 52.23, "longitude": 21.01}
            if "warsaw" in city.lower()
            else {"city": "Beijing", "country": "China", "country_code": "cn", "latitude": 39.90, "longitude": 116.40}
        ),
    )

    fallback_raw = plan_intercity_route.invoke(
        {
            "from_city": "Warsaw",
            "to_city": "Beijing",
            "preferred_mode": "flight",
            "departure_date": "2026-12-18",
        }
    )
    fallback_res = json.loads(fallback_raw)
    assert fallback_res["departure_date"] == "2026-12-18"
    assert fallback_res["is_estimated"] is True
    assert fallback_res["scheduled_options"] == []
    assert fallback_res["suggested_departure_window"] == "09:00-11:00"
    assert "2026-12-18" in fallback_res["booking_url"]

    flight_schedule_service.clear_local_flight_cache()
    mem_cache: dict[str, object] = {}
    monkeypatch.setattr(flight_schedule_service, "get_cached_json", lambda k: mem_cache.get(k))
    monkeypatch.setattr(
        flight_schedule_service,
        "set_cached_json",
        lambda k, v, expire_seconds=0: mem_cache.__setitem__(k, v),
    )
    monkeypatch.setattr(flight_schedule_service, "SERPAPI_API_KEY", "demo-serpapi-key")

    http_calls: list[dict[str, object]] = []

    class FakeResp:
        def __init__(self, payload: dict):
            self._payload = payload

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return self._payload

    class FakeHttpxClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str, params: dict | None = None, headers: dict | None = None):
            req_params = dict(params or {})
            http_calls.append({"url": url, "params": req_params})
            assert req_params.get("engine") == "google_flights"
            assert req_params["departure_id"] == "WAW"
            assert req_params["arrival_id"] == "PEK,PKX"
            assert req_params["outbound_date"] == "2026-12-18"
            assert req_params["type"] == "2"
            return FakeResp(
                {
                    "search_metadata": {
                        "google_flights_url": "https://www.google.com/travel/flights?hl=en&gl=us&curr=USD&tfs=CA998",
                    },
                    "best_flights": [
                        {
                            "total_duration": 600,
                            "price": 680,
                            "booking_token": "tok-ca998",
                            "flights": [
                                {
                                    "airline": "Air China",
                                    "flight_number": "CA 998",
                                    "departure_airport": {"id": "WAW", "time": "2026-12-18 19:00"},
                                    "arrival_airport": {"id": "PEK", "time": "2026-12-19 01:00"},
                                }
                            ],
                        }
                    ],
                }
            )

    monkeypatch.setattr(flight_schedule_service.httpx, "Client", FakeHttpxClient)

    live_res = intercity_service.estimate_intercity_route(
        "Warsaw",
        "Beijing",
        preferred_mode="flight",
        travelers=2,
        departure_date="2026-12-18",
    )
    assert len(http_calls) == 1
    assert live_res["is_estimated"] is False
    assert len(live_res["scheduled_options"]) == 1
    opt = live_res["scheduled_options"][0]
    assert opt["carrier"] == "Air China"
    assert opt["service_number"] == "CA 998"
    assert opt["flight_numbers"] == ["CA 998"]
    assert opt["stops"] == 0
    assert opt["departure_hub"] == "WAW"
    assert opt["arrival_hub"] == "PEK"
    assert opt["departure_time"] == "19:00"
    assert opt["arrival_time"] == "01:00"
    assert opt["arrival_day_offset"] == 1
    assert opt["booking_token"] == "tok-ca998"
    assert live_res["booking_url"] == "https://www.google.com/travel/flights?hl=en&gl=us&curr=USD&tfs=CA998"
    assert live_res["estimated_cost_per_person_usd"] == 680.0
    assert live_res["estimated_group_cost_usd"] == 1360.0

    # Repeat lookup hits cache with 0 new HTTP requests
    calls_before_repeat = len(http_calls)
    cached_res = intercity_service.estimate_intercity_route(
        "Warsaw",
        "Beijing",
        preferred_mode="flight",
        travelers=2,
        departure_date="2026-12-18",
    )
    assert len(http_calls) == calls_before_repeat
    assert cached_res["scheduled_options"][0]["service_number"] == "CA 998"


def test_overnight_arrival_hotel_rule_empty_meals_and_local_transport_endpoints(
    monkeypatch,
) -> None:
    from app.agents.travel_agent import (
        AgentDayDraft,
        AgentIntercityLegDraft,
        AgentMealDraft,
        AgentPlannerDraft,
        AgentSpotDraft,
        _repair_empty_days_if_needed,
    )
    import app.services.intercity_service as intercity_service
    import app.services.map_service as map_service
    import app.services.media_service as media_service

    monkeypatch.setattr(trip_service, "ENABLE_FREE_MAP_ENRICHMENT", False)
    monkeypatch.setattr(trip_service, "ENABLE_FREE_MEDIA_AND_PIN_ENRICHMENT", False)
    monkeypatch.setattr(intercity_service, "geocode_city_global", lambda city: None)

    draft = AgentPlannerDraft(
        summary="Warsaw to Beijing overnight CA998 trip.",
        intercity_legs=[
            AgentIntercityLegDraft(
                from_city="Warsaw",
                to_city="Beijing",
                mode="flight",
                departure_day=1,
                carrier="CA",
                service_number="CA998",
                departure_hub="WAW",
                arrival_hub="PEK",
                departure_time="19:00",
                arrival_time="01:00",
                arrival_day_offset=1,
                is_estimated=False,
                cost_per_person=650.0,
            ),
            AgentIntercityLegDraft(
                from_city="Beijing",
                to_city="Warsaw",
                mode="flight",
                departure_day=3,
                carrier="CA",
                service_number="CA997",
                departure_hub="PEK",
                arrival_hub="WAW",
                departure_time="15:00",
                arrival_time="19:30",
                arrival_day_offset=0,
                is_estimated=False,
                cost_per_person=650.0,
            ),
        ],
        days=[
            AgentDayDraft(
                day_index=1,
                city="Beijing",
                theme="Overnight Flight Departure",
                spots=[
                    AgentSpotDraft(
                        name="Flight CA998: WAW → PEK (+1)",
                        kind="transit",
                        is_estimated=False,
                        start_time="19:00",
                        end_time="01:00",
                        description="Overnight direct flight to Beijing Capital Airport.",
                        ticket_cost_per_person=0.0,
                    )
                ],
                meals=[],
                hotel_name="NUO Hotel Beijing",
                hotel_cost_per_night=180.0,
                transport_mode="taxi",
                daily_note="Pre-booked Night 1 hotel for 01:00+1 late check-in.",
            ),
            AgentDayDraft(
                day_index=2,
                city="Beijing",
                theme="Landing, Rest & Forbidden City",
                spots=[
                    AgentSpotDraft(
                        name="PEK Airport → NUO Hotel Transfer",
                        kind="transit",
                        start_time="01:00",
                        end_time="02:15",
                        description="Taxi from Terminal 3 to hotel.",
                        ticket_cost_per_person=0.0,
                    ),
                    AgentSpotDraft(
                        name="Hotel Check-in & Overnight Rest",
                        kind="rest",
                        start_time="02:15",
                        end_time="09:30",
                        description="Rest until morning.",
                        ticket_cost_per_person=0.0,
                    ),
                    AgentSpotDraft(
                        name="Forbidden City",
                        kind="sightseeing",
                        start_time="10:00",
                        end_time="13:00",
                        description="Explore the Imperial Palace.",
                        ticket_cost_per_person=10.0,
                    ),
                ],
                meals=[
                    AgentMealDraft(
                        name="Siji Minfu Roast Duck",
                        meal_type="lunch",
                        notes="Peking duck near the Palace.",
                        cost_per_person=35.0,
                    )
                ],
                hotel_name="NUO Hotel Beijing",
                hotel_cost_per_night=180.0,
                transport_mode="metro",
                daily_note="Rest after overnight landing.",
            ),
            AgentDayDraft(
                day_index=3,
                city="Beijing",
                theme="Morning Park & Flight Home",
                spots=[
                    AgentSpotDraft(
                        name="Temple of Heaven",
                        kind="sightseeing",
                        start_time="09:00",
                        end_time="11:30",
                        description="Morning walk before airport transfer.",
                        ticket_cost_per_person=5.0,
                    ),
                    AgentSpotDraft(
                        name="Flight CA997: PEK → WAW",
                        kind="transit",
                        is_estimated=False,
                        start_time="15:00",
                        end_time="19:30",
                        description="Return flight home.",
                        ticket_cost_per_person=0.0,
                    ),
                ],
                meals=[
                    AgentMealDraft(
                        name="King's Joy",
                        meal_type="lunch",
                        notes="Early lunch before PEK.",
                        cost_per_person=40.0,
                    )
                ],
                hotel_name=None,
                hotel_cost_per_night=0.0,
                transport_mode="taxi",
                daily_note="Head to PEK 3 hours early.",
            ),
        ],
    )

    # Transit day with spots=[transit] and meals=[] must NOT trigger empty-day repair
    class NoOpRepairLLM:
        def with_structured_output(self, *_args, **_kwargs):
            raise AssertionError("repair_empty_days should not invoke LLM on valid transit days")

        def invoke(self, _messages):
            raise AssertionError("repair_empty_days should not invoke fallback LLM")

    repaired = _repair_empty_days_if_needed(
        NoOpRepairLLM(),
        draft,
        [],
        day_count=3,
        target_lang_name="English",
        target_lang="en",
    )
    assert len(repaired.days[0].meals) == 0

    req = TripRequest(
        origin="Warsaw",
        destination="Beijing",
        return_to_origin=True,
        start_date="2026-12-18",
        end_date="2026-12-20",
        travelers=2,
        budget=4000,
    )
    itinerary = trip_service._assemble_itinerary_from_draft(
        request=req,
        rag_contexts=[],
        llm_draft=draft,
        day_count=3,
    )

    assert itinerary.intercity_legs[0].departure_date.isoformat() == "2026-12-18"
    assert itinerary.intercity_legs[0].service_number == "CA998"
    assert itinerary.intercity_legs[0].arrival_day_offset == 1
    # Day 1 keeps empty meals and Night-1 hotel (arrival 01:00 < 05:00)
    assert itinerary.days[0].meals == []
    assert itinerary.days[0].hotel is not None
    assert itinerary.days[0].spots[0].kind == "transit"
    # Day 2 local transport goes Airport -> Hotel; Day 3 goes Hotel -> Airport
    assert itinerary.days[1].transport[0].from_place == "PEK"
    assert itinerary.days[1].transport[0].to_place == "NUO Hotel Beijing"
    assert itinerary.days[2].transport[0].from_place == "Beijing downtown"
    assert itinerary.days[2].transport[0].to_place == "PEK"

    # Morning overnight landing (>= 05:00) with hotel_name=None omits Day 1 hotel
    draft_morning = draft.model_copy(deep=True)
    draft_morning.intercity_legs[0].arrival_time = "07:30"
    draft_morning.days[0].hotel_name = None
    draft_morning.days[0].hotel_cost_per_night = 0.0
    itinerary_morning = trip_service._assemble_itinerary_from_draft(
        request=req,
        rag_contexts=[],
        llm_draft=draft_morning,
        day_count=3,
    )
    assert itinerary_morning.days[0].hotel is None

    # Enrichment skips kind="transit" and kind="rest" blocks
    queried: list[str] = []
    monkeypatch.setattr(
        map_service,
        "_nominatim_lookup_first",
        lambda q, c: queried.append(q) or None,
    )
    monkeypatch.setattr(
        media_service,
        "fetch_wikipedia_image_url",
        lambda q, width=1280, client=None: (None, True),
    )
    monkeypatch.setattr(
        media_service,
        "fetch_verified_spot_photo",
        lambda name, city, **kw: queried.append(f"wiki:{name}") or (None, True),
    )
    monkeypatch.setattr(
        media_service,
        "_nominatim_geocode_place",
        lambda name, city, client=None: queried.append(f"media:{name}") or (None, True),
    )
    map_service.enrich_itinerary_with_free_map_data(itinerary)
    media_service.enrich_itinerary_with_free_media_and_pins(itinerary)
    assert all("CA998" not in q and "Check-in" not in q and "Transfer" not in q for q in queried)
