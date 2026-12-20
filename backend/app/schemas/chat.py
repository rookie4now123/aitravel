from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.trip import DestinationStop, IntercityTransportMode, Itinerary


class ChatMessageItem(BaseModel):
    """Single message in a multi-turn chat conversation."""

    role: Literal["user", "assistant"]
    content: str
    created_at: str


class TripSlots(BaseModel):
    """Incrementally collected single-city or multi-city trip requirements across chat turns."""

    origin: str | None = Field(default=None, description="Departure/home city (e.g., Warsaw)")
    destination: str | None = Field(default=None, description="Primary destination label")
    destinations: list[DestinationStop] = Field(
        default_factory=list,
        description="Ordered list of destination cities with optional per-city days",
    )
    return_to_origin: bool = Field(default=True, description="Whether to return to origin at the end")
    intercity_transport: IntercityTransportMode = Field(
        default="auto",
        description="Preferred inter-city mode: auto, flight, train, car, or vessel",
    )
    start_date: str | None = Field(default=None, description="ISO start date YYYY-MM-DD")
    end_date: str | None = Field(default=None, description="ISO end date YYYY-MM-DD")
    duration_days: int | None = Field(default=None, ge=1, le=30, description="Duration in days if start/end not both set")
    travelers: int | None = Field(default=None, ge=1, description="Number of travelers")
    budget: float | None = Field(default=None, ge=0, description="Target total budget in USD")
    preferences: list[str] = Field(default_factory=list, description="Spot views, attractions, restaurants, food, activities")
    pace: str | None = Field(default=None, description="relaxed, moderate, or compact")
    dietary_preferences: list[str] = Field(default_factory=list, description="Dietary preferences or restrictions")
    hotel_level: str | None = Field(default=None, description="Economy, Comfort, Premium, or Luxury")
    special_notes: str | None = Field(default=None, description="Additional notes (e.g., sunset views, no early wake up)")
    outbound_transit_hint: str | None = Field(
        default=None,
        description="Optional user-provided outbound flight/train code & times, e.g. 'CA998 19:00->01:00+1'",
    )
    return_transit_hint: str | None = Field(
        default=None,
        description="Optional user-provided return flight/train code & times",
    )


class AgentChatRequest(BaseModel):
    """Request payload for POST /trip/agent/chat and /trip/agent/chat/stream."""

    message: str = Field(..., min_length=1, description="User's natural-language travel message")
    session_id: str | None = Field(
        default=None,
        description="Existing chat session ID; omit on the first turn to start a new session",
    )
    user_id: str | None = Field(
        default=None,
        description="Optional registered user ID to recall & save long-term memories in SQLite",
    )
    guest_memories: list[str] = Field(
        default_factory=list,
        max_length=15,
        description="Optional browser localStorage memories for unregistered visitors (never stored in DB)",
    )
    current_itinerary: Itinerary | None = Field(
        default=None,
        description="Optional existing itinerary to attach to the chat session for editing or Q&A",
    )
    language: str | None = Field(
    default=None,
    description="Conversation & itinerary language code: en, pl, es, pt, de, fr, ja",
)

    @field_validator("guest_memories", mode="before")
    @classmethod
    def normalize_guest_memories(cls, values: object) -> list[str]:
        if not isinstance(values, list):
            return []
        return [str(m).strip()[:300] for m in values if isinstance(m, str) and m.strip()][:15]


class AgentChatResponse(BaseModel):
    """Unified response for conversational planning, clarification, editing, and Q&A."""

    session_id: str = Field(..., description="Session ID to send on subsequent chat turns")
    status: Literal["needs_clarification", "itinerary_ready", "itinerary_updated", "answered"] = Field(
        ...,
        description="Current conversation state",
    )
    assistant_message: str = Field(..., description="Message to display in the chatbox")
    missing_mandatory: list[str] = Field(
        default_factory=list,
        description="Missing required fields ('destination', 'dates', 'travelers', 'budget')",
    )
    awaiting_optional_preferences: bool = Field(
        default=False,
        description="True when mandatory fields are set and agent is asking once for optional preferences",
    )
    extracted_slots: TripSlots = Field(default_factory=TripSlots, description="Requirements extracted so far")
    itinerary: Itinerary | None = Field(default=None, description="Generated or updated itinerary when available")
    history: list[ChatMessageItem] = Field(default_factory=list, description="Full session conversation history")
    language: str = Field(default="en", description="Resolved language code for this response")