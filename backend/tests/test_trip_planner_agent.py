import json
from types import SimpleNamespace

import app.agents.trip_planner_agent as trip_planner_agent
from app.schemas.trip import (
    BudgetBreakdown,
    DayPlan,
    Itinerary,
    MealItem,
    SpotItem,
    TripEditRequest,
    TripRequest,
)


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
        hotel_level="Comfort",
        special_notes="Wants to watch the sunset and avoid early mornings",
    )


def build_planner_draft(day_count: int) -> trip_planner_agent.PlannerDraft:
    return trip_planner_agent.PlannerDraft(
        summary="This is a draft itinerary for a relaxed trip to Krakow.",
        tips=["Temperatures vary between morning and evening; bring a light jacket."],
        days=[
            trip_planner_agent.PlannerDayDraft(
                day_index=index + 1,
                theme=f"Day {index + 1} theme",
                spot_name=f"Spot {index + 1}",
                spot_description=f"Reason to recommend spot {index + 1}.",
                meal_name=f"Restaurant {index + 1}",
                meal_notes=f"Dining note {index + 1}",
                daily_note=f"Daily note {index + 1}",
            )
            for index in range(day_count)
        ],
    )


def install_fake_genai_client(monkeypatch, *, parsed=None, text: str = ""):
    captured: dict = {}

    class FakeModels:
        def generate_content(self, *, model, contents, config):
            captured["model"] = model
            captured["contents"] = contents
            captured["config"] = config
            return SimpleNamespace(parsed=parsed, text=text, usage_metadata=None)

    fake_client = SimpleNamespace(models=FakeModels())
    monkeypatch.setattr(trip_planner_agent, "_build_genai_client", lambda: fake_client)
    return captured


def test_collect_trip_context_calls_rag_tool_with_expected_arguments(monkeypatch) -> None:
    captured = {}

    def fake_get_destination_guide_context(destination, preferences, pace, special_notes, top_k):
        captured["destination"] = destination
        captured["preferences"] = preferences
        captured["pace"] = pace
        captured["special_notes"] = special_notes
        captured["top_k"] = top_k
        return ["Guide snippet 1", "Guide snippet 2"]

    monkeypatch.setattr(
        trip_planner_agent,
        "get_destination_guide_context",
        fake_get_destination_guide_context,
    )

    results = trip_planner_agent.collect_trip_context(
        "Krakow",
        ["food", "photography"],
        pace="relaxed",
        special_notes="Wants to watch the sunset and avoid early mornings",
    )

    assert results == ["Guide snippet 1", "Guide snippet 2"]
    assert captured == {
        "destination": "Krakow",
        "preferences": ["food", "photography"],
        "pace": "relaxed",
        "special_notes": "Wants to watch the sunset and avoid early mornings",
        "top_k": 5,
    }


def test_generate_planner_draft_returns_none_when_api_key_is_missing(monkeypatch) -> None:
    monkeypatch.setattr(trip_planner_agent, "LLM_API_KEY", "")
    monkeypatch.setattr(trip_planner_agent, "LLM_USE_VERTEXAI", False)
    monkeypatch.setattr(trip_planner_agent, "GOOGLE_CLOUD_PROJECT", "")

    result = trip_planner_agent.generate_planner_draft(
        request=build_trip_request(),
        rag_contexts=["Krakow Old Town is suitable for a slow tour."],
        day_count=3,
    )

    assert result is None


def test_generate_planner_draft_returns_structured_result_with_mock_llm(monkeypatch) -> None:
    monkeypatch.setattr(trip_planner_agent, "LLM_MODEL", "fake-model")
    expected_result = build_planner_draft(day_count=3)
    captured = install_fake_genai_client(monkeypatch, parsed=expected_result)

    result = trip_planner_agent.generate_planner_draft(
        request=build_trip_request(),
        rag_contexts=[
            "Krakow Old Town is pleasant for evening strolls.",
            "Vistula Boulevards are great for cycling.",
        ],
        day_count=3,
    )

    assert result == expected_result
    assert captured["model"] == "fake-model"


def test_generate_planner_draft_builds_prompt_with_request_and_rag_context(monkeypatch) -> None:
    monkeypatch.setattr(trip_planner_agent, "LLM_MODEL", "fake-model")
    expected_result = build_planner_draft(day_count=3)
    captured = install_fake_genai_client(monkeypatch, parsed=expected_result)

    trip_planner_agent.generate_planner_draft(
        request=build_trip_request(),
        rag_contexts=[
            "Krakow Old Town is pleasant for evening strolls.",
            "Vistula Boulevards are great for cycling.",
        ],
        day_count=3,
    )

    system_instruction = captured["config"].system_instruction
    user_prompt = captured["contents"]
    assert "travel planning assistant" in system_instruction
    assert "Destination: Krakow" in user_prompt
    assert "Preferences: old town, photography, food" in user_prompt
    assert "Local Guide Context:" in user_prompt
    assert "Krakow Old Town is pleasant for evening strolls." in user_prompt
    assert "Vistula Boulevards are great for cycling." in user_prompt


def test_generate_planner_draft_returns_none_when_day_count_mismatches(monkeypatch) -> None:
    wrong_result = build_planner_draft(day_count=2)
    install_fake_genai_client(monkeypatch, parsed=wrong_result)

    result = trip_planner_agent.generate_planner_draft(
        request=build_trip_request(),
        rag_contexts=["Krakow Old Town is pleasant for evening strolls."],
        day_count=3,
    )

    assert result is None


def test_generate_day_edit_draft_accepts_nested_day_shape_via_fallback(monkeypatch) -> None:
    """Verify raw JSON fallback normalizes nested spots/meals/notes if parsed is None."""
    raw_json = json.dumps(
        {
            "theme": "A more relaxed slow tour of Kazimierz",
            "spots": [
                {
                    "name": "Kazimierz Quarter",
                    "description": "Great for cafes, galleries, and relaxed walking.",
                }
            ],
            "meals": [
                {
                    "name": "Local Zapiekanka & Cafe",
                    "notes": "Keep a relaxed pace, vegetarian friendly.",
                }
            ],
            "notes": ["Start late in the morning and enjoy Kazimierz cafes."],
        },
        ensure_ascii=False,
    )
    install_fake_genai_client(monkeypatch, parsed=None, text=raw_json)

    itinerary = build_planner_draft(day_count=3)
    target_day = DayPlan(
        day_index=2,
        date="2026-12-11",
        theme="Original theme",
        spots=[
            SpotItem(
                name="Wawel Castle",
                start_time="10:00",
                end_time="12:00",
                description="Original attraction description",
                estimated_cost=50.0,
                location="Krakow",
            )
        ],
        meals=[
            MealItem(
                name="Milk Bar",
                meal_type="Lunch",
                estimated_cost=30.0,
                notes="Original dining description",
            )
        ],
        notes=["Original note"],
    )
    request = TripEditRequest(
        trip_id="trip_demo",
        current_itinerary=Itinerary(
            trip_id="trip_demo",
            destination="Krakow",
            summary=itinerary.summary,
            days=[],
            estimated_budget=1000,
            budget_breakdown=BudgetBreakdown(
                transport=100,
                hotel=300,
                meals=200,
                tickets=100,
                other=100,
                total=800,
            ),
            tips=[],
            source_notes=[],
        ),
        user_instruction="Make day two more relaxed, don't schedule it too full",
        edit_scope="day_2",
        preserve_constraints=["preserve budget structure"],
    )

    result = trip_planner_agent.generate_day_edit_draft(request, target_day)

    assert result is not None
    assert result.theme == "A more relaxed slow tour of Kazimierz"
    assert result.spot_name == "Kazimierz Quarter"
    assert result.spot_description == "Great for cafes, galleries, and relaxed walking."
    assert result.meal_name == "Local Zapiekanka & Cafe"
    assert result.meal_notes == "Keep a relaxed pace, vegetarian friendly."
    assert result.daily_note == "Start late in the morning and enjoy Kazimierz cafes."
