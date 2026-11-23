from fastapi import APIRouter, HTTPException

from app.schemas.chat import AgentChatRequest, AgentChatResponse
from app.schemas.trip import (
    Itinerary,
    TripDetailResponse,
    TripEditRequest,
    TripListResponse,
    TripRequest,
    TripSaveRequest,
)
from app.services.chat_service import get_agent_chat_session, handle_agent_chat
from app.services.storage_service import (
    delete_itinerary_by_trip_id,
    get_itinerary_by_trip_id,
    list_saved_itineraries,
    save_itinerary,
)
from app.services.trip_service import (
    edit_trip_itinerary,
    generate_agent_trip_itinerary,
    generate_trip_itinerary,
)


router = APIRouter(prefix="/trip", tags=["trip"])


@router.get("", response_model=TripListResponse)
def list_trips() -> TripListResponse:
    """Return the saved itinerary summary list."""
    return list_saved_itineraries()


@router.post("/generate", response_model=Itinerary)
def generate_trip(request: TripRequest) -> Itinerary:
    """Generate structured itinerary using the standard single-shot workflow."""
    return generate_trip_itinerary(request)


@router.post("/agent/generate", response_model=Itinerary)
def generate_trip_with_agent(request: TripRequest) -> Itinerary:
    """Generate structured itinerary using the 4-tool + Critic AI agent."""
    return generate_agent_trip_itinerary(request)


@router.post("/agent/chat", response_model=AgentChatResponse)
def chat_with_travel_agent(request: AgentChatRequest) -> AgentChatResponse:
    """
    Conversational travel agent endpoint:
    - Extracts destination, dates, budget, and preferences from natural language
    - Enforces mandatory destination + dates
    - Asks once for optional preferences (budget, views, restaurants/food) if missing
    - Hands off to the 4-tool + Critic Travel Agent to generate, and Day Editor for follow-up edits
    """
    return handle_agent_chat(request)


@router.get("/agent/chat/{session_id}", response_model=AgentChatResponse)
def get_chat_session_detail(session_id: str) -> AgentChatResponse:
    """Reload an existing multi-turn chat session and its latest itinerary."""
    session_response = get_agent_chat_session(session_id)
    if session_response is None:
        raise HTTPException(status_code=404, detail="Chat session not found.")
    return session_response


@router.post("/edit", response_model=Itinerary)
def edit_trip(request: TripEditRequest) -> Itinerary:
    """Export updated itinerary based on user edit instructions."""
    return edit_trip_itinerary(request)


@router.post("/save")
def save_trip(request: TripSaveRequest) -> dict[str, str]:
    """Save itinerary and return trip_id."""
    itinerary = (
        request.itinerary.model_copy(update={"trip_id": request.trip_id})
        if request.trip_id
        else request.itinerary
    )
    saved_trip_id = save_itinerary(itinerary)
    return {
        "message": "Trip itinerary saved successfully.",
        "trip_id": saved_trip_id,
    }


@router.get("/{trip_id}", response_model=TripDetailResponse)
def get_trip_detail(trip_id: str) -> TripDetailResponse:
    """Query saved itinerary by trip_id."""
    trip_detail = get_itinerary_by_trip_id(trip_id)
    if trip_detail is None:
        raise HTTPException(status_code=404, detail="Trip not found.")
    return trip_detail


@router.delete("/{trip_id}")
def delete_trip(trip_id: str) -> dict[str, str]:
    """Delete saved itinerary by trip_id."""
    deleted = delete_itinerary_by_trip_id(trip_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Trip not found.")
    return {
        "message": "Trip itinerary deleted successfully.",
        "trip_id": trip_id,
    }