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