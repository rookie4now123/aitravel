from pathlib import Path
import sys

import pytest
from pydantic import ValidationError


# Allow direct imports from backend/app when running tests from this file.
CURRENT_FILE = Path(__file__).resolve()
BACKEND_DIR = CURRENT_FILE.parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.models.schemas import (  # noqa: E402
    BudgetBreakdown,
    DayPlan,
    HotelItem,
    Itinerary,
    MealItem,
    SpotItem,
    TransportItem,
    TripEditRequest,
    TripRequest,
    TripSaveRequest,
)


def build_trip_request() -> TripRequest:
    return TripRequest(
        destination="Dali",
        start_date="2026-12-10",
        end_date="2026-12-12",
        travelers=2,
        budget=3200,
        preferences=["scenery", "photography", "food"],
        pace="Relaxed",
        dietary_preferences=["less spicy"],
        hotel_level="Comfort",
        special_notes="Don't want to wake up too early; please include a sunset-friendly spot.",
    )


def build_itinerary() -> Itinerary:
    day_one = DayPlan(
        day_index=1,
        date="2026-12-10",
        theme="tour of the old town",
        spots=[
            SpotItem(
                name="Krakow Old Town",
                start_time="10:00",
                end_time="12:00",
                description="Walk around the old town and get used to the travel rhythm.",
                estimated_cost=0,
                location="Krakow Old Town",
            )
        ],
        meals=[
            MealItem(
                name="Old Town Rice Noodle Shop",
                meal_type="Lunch",
                estimated_cost=60,
                notes="Mild flavor options available.",
            )
        ],
        hotel=HotelItem(
            name="Old Town Comfort Guesthouse",
            level="Comfort",
            estimated_cost=280,
            location="Near Dali Ancient Town",
        ),
        transport=[
            TransportItem(
                mode="Taxi",
                from_place="Dali Station",
                to_place="Dali Ancient Town",
                estimated_cost=35,
                duration="40 minutes",
            )
        ],
        notes=["Keep the first day as relaxed as possible; don't schedule too tightly."],
    )

    return Itinerary(
        trip_id="trip_dali_demo_001",
        destination="Dali",
        summary="A sample 3-day itinerary suitable for two people traveling at a relaxed pace.",
        days=[day_one],
        estimated_budget=1550,
        budget_breakdown=BudgetBreakdown(
            transport=335,
            hotel=640,
            meals=180,
            tickets=120,
            other=275,
            total=1550,
        ),
        tips=["There is a large temperature difference between morning and evening; bringing a light jacket is recommended."],
        source_notes=["This result is currently manual demo data for Day 2."],
    )


def test_trip_request_can_be_created_successfully() -> None:
    request = build_trip_request()

    assert request.destination == "Dali"
    assert request.travelers == 2
    assert request.budget == 3200
    assert request.preferences == ["scenery", "photography", "food"]


def test_trip_request_rejects_invalid_travelers() -> None:
    with pytest.raises(ValidationError):
        TripRequest(
            destination="Dali",
            start_date="2026-04-10",
            end_date="2026-04-12",
            travelers=0,
            budget=3200,
        )


def test_trip_request_rejects_negative_budget() -> None:
    with pytest.raises(ValidationError):
        TripRequest(
            destination="Dali",
            start_date="2026-04-10",
            end_date="2026-04-12",
            travelers=2,
            budget=-1,
        )


def test_itinerary_can_be_created_successfully() -> None:
    '''Test whether the Itinerary model can be created successfully'''
    itinerary = build_itinerary()

    assert itinerary.trip_id == "trip_dali_demo_001"
    assert itinerary.destination == "Dali"
    assert len(itinerary.days) == 1
    assert itinerary.days[0].theme == "tour of the old town"
    assert itinerary.budget_breakdown.total == 1550


def test_day_plan_contains_nested_objects() -> None:
    '''Test whether nested objects in the DayPlan model are created correctly'''
    itinerary = build_itinerary()
    first_day = itinerary.days[0]

    assert isinstance(first_day.spots[0], SpotItem)
    assert isinstance(first_day.meals[0], MealItem)
    assert isinstance(first_day.hotel, HotelItem)
    assert isinstance(first_day.transport[0], TransportItem)


def test_trip_edit_request_can_wrap_existing_itinerary() -> None:
    '''Test whether the TripEditRequest model can correctly wrap an existing Itinerary'''
    itinerary = build_itinerary()

    edit_request = TripEditRequest(
        trip_id=itinerary.trip_id,
        current_itinerary=itinerary,
        user_instruction="Make day two more relaxed",
        edit_scope="day_2",
        preserve_constraints=["preserve relaxed pace"],
    )

    assert edit_request.trip_id == "trip_dali_demo_001"
    assert edit_request.current_itinerary.destination == "Dali"
    assert edit_request.user_instruction == "Make day two more relaxed"


def test_trip_save_request_can_hold_full_itinerary() -> None:
    '''Test whether the TripSaveRequest model can correctly hold a complete Itinerary'''
    itinerary = build_itinerary()

    save_request = TripSaveRequest(
        trip_id=itinerary.trip_id,
        itinerary=itinerary,
        user_id="user_001",
    )

    assert save_request.trip_id == "trip_dali_demo_001"
    assert save_request.itinerary.summary == "A sample 3-day itinerary suitable for two people traveling at a relaxed pace."
    assert save_request.user_id == "user_001"