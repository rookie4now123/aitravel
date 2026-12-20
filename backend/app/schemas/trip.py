from __future__ import annotations

from datetime import date as DateType, datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator


MAX_TRIP_DAYS = 30
IntercityTransportMode = Literal["auto", "flight", "train", "car", "vessel"]
SpotBlockKind = Literal["sightseeing", "transit", "checkin", "rest"]


class DestinationStop(BaseModel):
    """A destination stop in a single-city or multi-city trip."""

    city: str = Field(..., min_length=1, description="Destination city name, e.g., Miami or Los Angeles")
    days: int | None = Field(
        default=None,
        ge=1,
        le=MAX_TRIP_DAYS,
        description="Optional exact number of days to spend in this city; omit to let the AI allocate days",
    )


class TripRequest(BaseModel):
    """Generate a single-city or door-to-door multi-city trip itinerary."""

    destination: str = Field(
        default="",
        description="Primary destination (or auto-filled summary when `destinations` list is provided)",
    )
    origin: str | None = Field(
        default=None,
        description="Optional departure/home city for door-to-door planning, e.g., Warsaw",
    )
    destinations: list[DestinationStop] = Field(
        default_factory=list,
        description="Ordered list of destination stops (e.g., Miami, Los Angeles) with optional per-city days",
    )
    return_to_origin: bool = Field(
        default=True,
        description="When `origin` is set, whether to include the return leg back to `origin`",
    )
    intercity_transport: IntercityTransportMode = Field(
        default="auto",
        description="Preferred inter-city transport mode: 'auto' (defaults to flight for long-haul), 'flight', 'train', 'car', or 'vessel'",
    )
    language: str | None = Field(
    default=None,
    description="Output language code: en, pl, es, pt, de, fr, ja (falls back to Accept-Language header)",
)
    start_date: DateType = Field(..., description="Start date of the trip")
    end_date: DateType = Field(..., description="End date of the trip")
    travelers: int = Field(..., ge=1, description="Number of travelers")
    budget: float = Field(..., ge=0, description="Total budget in USD")
    preferences: list[str] = Field(default_factory=list, description="Travel preference tags")
    pace: str | None = Field(default=None, description="Pace of the trip, e.g., relaxed, moderate, compact")
    dietary_preferences: list[str] = Field(
        default_factory=list,
        description="Dietary preferences or restrictions",
    )
    hotel_level: str | None = Field(default=None, description="Hotel level preference")
    special_notes: str | None = Field(default=None, description="Special notes or requirements")
    user_id: str | None = Field(
        default=None,
        description="Optional authenticated user ID to recall & save long-term memories in SQLite",
    )
    guest_memories: list[str] = Field(
        default_factory=list,
        max_length=15,
        description="Optional browser-localStyle preferences for unregistered visitors (never stored in DB)",
    )
    outbound_transit_hint: str | None = Field(
        default=None,
        description="Optional user-provided outbound flight/train code & times, e.g. 'CA998 19:00->01:00+1'",
    )
    return_transit_hint: str | None = Field(
        default=None,
        description="Optional user-provided return flight/train code & times",
    )

    @model_validator(mode="after")
    def validate_trip_inputs(self) -> "TripRequest":
        if self.origin is not None:
            self.origin = self.origin.strip() or None

        cleaned_stops: list[DestinationStop] = []
        for stop in self.destinations:
            city_clean = stop.city.strip()
            if city_clean:
                cleaned_stops.append(DestinationStop(city=city_clean, days=stop.days))
        self.destinations = cleaned_stops

        self.destination = (self.destination or "").strip()
        if not self.destinations and self.destination:
            # Support comma/arrow-separated destination strings as a convenient shorthand
            if "→" in self.destination:
                parts = [p.strip() for p in self.destination.split("→") if p.strip()]
            elif "->" in self.destination:
                parts = [p.strip() for p in self.destination.split("->") if p.strip()]
            else:
                parts = [self.destination]
            self.destinations = [DestinationStop(city=p) for p in parts]

        if not self.destinations:
            raise ValueError("Provide at least one destination (via `destination` or `destinations`).")

        if not self.destination:
            self.destination = " → ".join(stop.city for stop in self.destinations)

        if self.end_date < self.start_date:
            raise ValueError("end_date must be on or after start_date.")

        day_count = (self.end_date - self.start_date).days + 1
        if day_count > MAX_TRIP_DAYS:
            raise ValueError(f"Trip duration cannot exceed {MAX_TRIP_DAYS} days.")

        specified_days_sum = sum(stop.days for stop in self.destinations if stop.days is not None)
        if specified_days_sum > day_count:
            raise ValueError(
                f"Sum of requested per-city days ({specified_days_sum}) exceeds total trip duration ({day_count} days)."
            )

        self.guest_memories = [m.strip()[:300] for m in self.guest_memories if m and m.strip()][:15]
        return self


class TripEditRequest(BaseModel):
    """Modify the itinerary request."""

    trip_id: str = Field(..., description="Trip ID to be edited")
    current_itinerary: "Itinerary" = Field(..., description="Current complete itinerary")
    user_instruction: str = Field(..., min_length=1, description="User's new modification request")
    edit_scope: str | None = Field(default=None, description="Scope of the edit")
    preserve_constraints: list[str] = Field(
        default_factory=list,
        description="Conditions to be preserved as much as possible",
    )
    language: str | None = Field(
    default=None,
    description="Output language code: en, pl, es, pt, de, fr, ja",
)


class TripSaveRequest(BaseModel):
    """Save request for the current itinerary."""

    trip_id: str = Field(..., description="ID of the itinerary to be saved")
    itinerary: "Itinerary" = Field(..., description="Complete itinerary data")
    user_id: str | None = Field(default=None, description="User ID, optional for the current version")


class SpotItem(BaseModel):
    """Single spot."""

    name: str = Field(..., description="Spot name")
    start_time: str | None = Field(default=None, description="Start time")
    end_time: str | None = Field(default=None, description="End time")
    description: str | None = Field(default=None, description="Spot arrangement description")
    estimated_cost: float = Field(default=0.0, ge=0, description="Estimated cost")
    location: str | None = Field(default=None, description="Spot location description")
    image_url: str | None = Field(default=None, description="Spot image URL")
    address: str | None = Field(default=None, description="Spot detailed address")
    latitude: float | None = Field(default=None, description="Spot latitude")
    longitude: float | None = Field(default=None, description="Spot longitude")
    poi_id: str | None = Field(default=None, description="POI ID returned by the map service")
    kind: SpotBlockKind = Field(
        default="sightseeing",
        description="Schedule block kind: sightseeing, transit, checkin, or rest",
    )
    is_estimated: bool | None = Field(
        default=None,
        description="True when a transit block uses an estimated window rather than live/user-verified schedule",
    )


class MealItem(BaseModel):
    """Single meal arrangement."""

    name: str = Field(..., description="Restaurant or meal suggestion name")
    meal_type: str = Field(..., description="Breakfast, lunch, dinner, etc.")
    estimated_cost: float = Field(default=0.0, ge=0, description="Estimated cost")
    notes: str | None = Field(default=None, description="Additional notes")
    address: str | None = Field(default=None, description="Restaurant address")
    latitude: float | None = Field(default=None, description="Restaurant latitude")
    longitude: float | None = Field(default=None, description="Restaurant longitude")


class HotelItem(BaseModel):
    """Single hotel arrangement."""

    name: str = Field(..., description="Hotel name")
    level: str | None = Field(default=None, description="Hotel level")
    estimated_cost: float = Field(default=0.0, ge=0, description="Estimated cost")
    location: str | None = Field(default=None, description="Hotel location")
    address: str | None = Field(default=None, description="Hotel detailed address")
    latitude: float | None = Field(default=None, description="Hotel latitude")
    longitude: float | None = Field(default=None, description="Hotel longitude")


class TransportItem(BaseModel):
    """Single local transport arrangement."""

    mode: str = Field(..., description="Transport mode, e.g., walking, tram, taxi, bus")
    from_place: str | None = Field(default=None, description="Departure place")
    to_place: str | None = Field(default=None, description="Destination")
    estimated_cost: float = Field(default=0.0, ge=0, description="Estimated cost")
    duration: str | None = Field(default=None, description="Expected duration")
    distance_km: float | None = Field(default=None, ge=0, description="Expected distance, in kilometers")
    estimated_minutes: int | None = Field(default=None, ge=0, description="Expected duration, in minutes")


class TravelLeg(BaseModel):
    """Door-to-door inter-city travel leg (flight, train, car, or vessel)."""

    from_city: str = Field(..., description="Departure city")
    to_city: str = Field(..., description="Arrival city")
    mode: str = Field(default="flight", description="flight, train, car, or vessel")
    departure_day: int | None = Field(default=None, ge=1, description="Day index when this leg takes place")
    departure_date: DateType | None = Field(default=None, description="Calendar departure date YYYY-MM-DD")
    carrier: str | None = Field(default=None, description="Airline or operator name/code, e.g. 'Air China' or 'CA'")
    service_number: str | None = Field(default=None, description="Verified flight/train number, e.g. 'LO 29' or 'CA 998' (null if estimated)")
    flight_numbers: list[str] = Field(
        default_factory=list,
        description="All flight segment numbers for this leg, e.g. ['LO 29'] or ['LO 3', 'UA 120']",
    )
    departure_hub: str | None = Field(default=None, description="Departure airport IATA code or station name")
    arrival_hub: str | None = Field(default=None, description="Arrival airport IATA code or station name")
    departure_time: str | None = Field(default=None, description="Local 24h departure time HH:MM")
    arrival_time: str | None = Field(default=None, description="Local 24h arrival time HH:MM")
    arrival_day_offset: int = Field(default=0, ge=0, description="0 = same day, 1 = next day (+1), etc.")
    stops: int | None = Field(default=None, ge=0, description="Number of layovers (0 = direct)")
    is_estimated: bool = Field(default=True, description="False only when backed by live schedule API or user input")
    estimated_distance_km: float | None = Field(default=None, ge=0, description="Estimated distance in km")
    estimated_duration_hours: float | None = Field(default=None, ge=0, description="Estimated travel duration in hours")
    estimated_cost: float = Field(default=0.0, ge=0, description="Total estimated group cost in USD")
    from_latitude: float | None = Field(default=None, description="Origin city latitude for map arc")
    from_longitude: float | None = Field(default=None, description="Origin city longitude for map arc")
    to_latitude: float | None = Field(default=None, description="Destination city latitude for map arc")
    to_longitude: float | None = Field(default=None, description="Destination city longitude for map arc")
    booking_url: str | None = Field(default=None, description="Free deep link to check live flights/routes")
    booking_token: str | None = Field(default=None, description="SerpApi booking_token for optional airline checkout lookup")
    notes: str | None = Field(default=None, description="Route notes (airports, hubs, jet lag, scenic stops)")


class BudgetBreakdown(BaseModel):
    """Budget breakdown."""

    transport: float = Field(default=0.0, ge=0, description="Local + inter-city transport budget")
    hotel: float = Field(default=0.0, ge=0, description="Accommodation budget")
    meals: float = Field(default=0.0, ge=0, description="Meals budget")
    tickets: float = Field(default=0.0, ge=0, description="Tickets budget")
    other: float = Field(default=0.0, ge=0, description="Other budget")
    total: float = Field(default=0.0, ge=0, description="Total budget")


class DayPlan(BaseModel):
    """Single day itinerary."""

    day_index: int = Field(..., ge=1, description="Day index")
    date: DateType | None = Field(default=None, description="Current Date")
    city: str | None = Field(default=None, description="City for this day in multi-city itineraries")
    theme: str | None = Field(default=None, description="Current Topic")
    spots: list[SpotItem] = Field(default_factory=list, description="Spots")
    meals: list[MealItem] = Field(default_factory=list, description="Meals")
    hotel: HotelItem | None = Field(default=None, description="Hotel")
    transport: list[TransportItem] = Field(default_factory=list, description="Local Transport")
    notes: list[str] = Field(default_factory=list, description="Notes")


class Itinerary(BaseModel):
    """Completed Itinerary (supports single-city and door-to-door multi-city trips)."""

    trip_id: str = Field(..., description="Unique tag")
    destination: str = Field(..., description="Primary destination or route label (e.g., Miami → Los Angeles)")
    origin: str | None = Field(default=None, description="Departure/home city when door-to-door planning is used")
    destinations: list[str] = Field(default_factory=list, description="Ordered list of destination cities")
    summary: str = Field(..., description="Trip overview")
    intercity_legs: list[TravelLeg] = Field(
        default_factory=list,
        description="Door-to-door inter-city legs (flights, trains, cars, vessels) with coordinates for map rendering",
    )
    language: str = Field(
    default="en",
    description="Language code in which this itinerary was generated",
)
    days: list[DayPlan] = Field(default_factory=list, description="Daily itineraries")
    estimated_budget: float = Field(default=0.0, ge=0, description="Total budget")
    budget_breakdown: BudgetBreakdown = Field(..., description="Budget breakdown")
    tips: list[str] = Field(default_factory=list, description="Travel tips")
    hero_image_url: str | None = Field(
        default=None,
        description="Wide destination hero photo URL (e.g., from Wikimedia/Wikipedia)",
    )
    packing_tips: list[str] = Field(
        default_factory=list,
        description="Multi-climate packing & travel readiness tips",
    )
    source_notes: list[str] = Field(
        default_factory=list,
        description="RAG, tool calls, critic scores, or explanations",
    )


class TripDetailResponse(BaseModel):
    """Search returned response when querying saved itinerary by trip_id."""

    trip_id: str = Field(..., description="Itinerary ID")
    user_id: str | None = Field(default=None, description="Owner user ID")
    itinerary: Itinerary = Field(..., description="Completed Itinerary")
    created_at: datetime | None = Field(default=None, description="Creation Time")
    updated_at: datetime | None = Field(default=None, description="Update Time")


class TripSummaryItem(BaseModel):
    """Summary information of the saved itinerary."""

    trip_id: str = Field(..., description="Itinerary ID")
    user_id: str | None = Field(default=None, description="Owner user ID")
    destination: str = Field(..., description="Destination")
    summary: str = Field(..., description="Trip overview")
    created_at: datetime | None = Field(default=None, description="Creation Time")
    updated_at: datetime | None = Field(default=None, description="Update Time")


class TripListResponse(BaseModel):
    """Search response structure for itinerary list."""

    total: int = Field(..., ge=0, description="List Sum")
    items: list[TripSummaryItem] = Field(default_factory=list, description="Itinerary Summary List")


WeatherAlertType = Literal["rain", "extreme_heat", "extreme_cold", "storm"]


class WeatherConflictStop(BaseModel):
    stop_index: int = Field(..., ge=0)
    name: str
    reason: str


class WeatherConflictDay(BaseModel):
    day_index: int = Field(..., ge=1)
    date: str
    city: str | None = None
    alert_type: WeatherAlertType
    precip_prob: int | None = None
    temp_max: float | None = None
    temp_min: float | None = None
    summary: str
    affected_stops: list[WeatherConflictStop] = Field(default_factory=list)


class IndoorStopCandidate(BaseModel):
    name: str
    category: str = "indoor_venue"
    address: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    poi_id: str | None = None
    estimated_duration_minutes: int = Field(default=90, ge=15, le=480)
    estimated_cost: float | None = Field(default=None, ge=0)
    description: str


class WeatherSwapSuggestion(BaseModel):
    swap_id: str
    day_index: int = Field(..., ge=1)
    stop_index: int = Field(..., ge=0)
    original_stop_name: str
    suggested_stop: IndoorStopCandidate
    reason: str
    updated_transit_minutes: int | None = Field(default=None, ge=0)


class WeatherReplanRequest(BaseModel):
    day_index: int = Field(..., ge=1)
    current_itinerary: Itinerary | None = None
    weather_summary: str | None = None
    alert_type: WeatherAlertType | None = None
    precip_prob: int | None = Field(default=None, ge=0, le=100)
    language: str | None = None


class WeatherReplanResponse(BaseModel):
    trip_id: str
    day_index: int = Field(..., ge=1)
    weather_summary: str
    alert_type: WeatherAlertType | None = None
    swaps: list[WeatherSwapSuggestion] = Field(default_factory=list)


class ApplyWeatherSwapsRequest(BaseModel):
    day_index: int = Field(..., ge=1)
    swaps: list[WeatherSwapSuggestion] = Field(default_factory=list)
    current_itinerary: Itinerary | None = None
    persist: bool = True