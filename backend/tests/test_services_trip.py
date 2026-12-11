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
