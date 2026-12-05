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
    from app.agents.travel_agent import AgentDayDraft, AgentPlannerDraft

    draft = AgentPlannerDraft(
        summary="2-day Vienna & Krakow trip.",
        days=[
            AgentDayDraft(
                day_index=1,
                city="Krakow",
                theme="Royal Castle",
                spot_name="Wawel Royal Castle (State Rooms)",
                spot_description="Historic castle",
                meal_name="Starka",
                meal_notes="Dinner",
                hotel_name="Hotel Polski Pod Białym Orłem",
                daily_note="Arrive and explore",
            ),
            AgentDayDraft(
                day_index=2,
                city="Vienna",
                theme="Belvedere Art",
                spot_name="Upper Belvedere Palace & Gardens",
                spot_description="Klimt collection",
                meal_name="Figlmüller",
                meal_notes="Lunch",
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