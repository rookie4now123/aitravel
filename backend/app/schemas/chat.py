from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.trip import Itinerary


class ChatMessageItem(BaseModel):
    """Single message in a multi-turn chat conversation."""

    role: Literal["user", "assistant"]
    content: str
    created_at: str


class TripSlots(BaseModel):
    """Incrementally collected trip requirements across chat turns."""

    destination: str | None = Field(default=None, description="Target city/destination")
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


class AgentChatRequest(BaseModel):
    """Request payload for POST /trip/agent/chat."""
    user_id: str | None = Field(
    default=None,
    description="Optional user ID to recall & save long-term travel memories across trips",
)
    message: str = Field(..., min_length=1, description="User's natural-language travel message")
    session_id: str | None = Field(
        default=None,
        description="Existing chat session ID; omit on the first turn to start a new session",
    )
    current_itinerary: Itinerary | None = Field(
        default=None,
        description="Optional existing itinerary to attach to the chat session for editing or Q&A",
    )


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
        description="Missing required fields ('destination', 'dates')",
    )
    awaiting_optional_preferences: bool = Field(
        default=False,
        description="True when mandatory fields are set and agent is asking once for optional preferences",
    )
    extracted_slots: TripSlots = Field(default_factory=TripSlots, description="Requirements extracted so far")
    itinerary: Itinerary | None = Field(default=None, description="Generated or updated itinerary when available")
    history: list[ChatMessageItem] = Field(default_factory=list, description="Full session conversation history")