import json
import queue
import threading
from typing import Any, Callable

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse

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
from app.services.observability_service import get_observability_summary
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
_STREAM_END = object()


def _format_sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _create_sse_response(worker_fn: Callable[[Callable[[str, dict[str, Any]], None]], Any]) -> StreamingResponse:
    """Run a blocking agent function on a background thread and stream SSE events in real time."""
    event_queue: queue.Queue = queue.Queue()

    def emit(event_type: str, payload: dict[str, Any]) -> None:
        event_queue.put((event_type, payload))

    def runner() -> None:
        try:
            result = worker_fn(emit)
            result_data = (
                result.model_dump(mode="json")
                if hasattr(result, "model_dump")
                else result
            )
            event_queue.put(("result", result_data))
            event_queue.put(("done", {"status": "completed"}))
        except Exception as exc:
            event_queue.put(("error", {"detail": str(exc)}))
        finally:
            event_queue.put(_STREAM_END)

    threading.Thread(target=runner, daemon=True).start()

    def event_generator():
        while True:
            try:
                item = event_queue.get(timeout=15.0)
            except queue.Empty:
                yield ": keep-alive\n\n"
                continue
            if item is _STREAM_END:
                break
            event_type, payload = item
            yield _format_sse(event_type, payload)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("", response_model=TripListResponse)
def list_trips(user_id: str | None = Query(default=None, description="Optional user ID filter")) -> TripListResponse:
    """Return the saved itinerary summary list."""
    return list_saved_itineraries(user_id=user_id)


@router.post("/generate", response_model=Itinerary)
def generate_trip(request: TripRequest) -> Itinerary:
    """Generate structured itinerary using the standard single-shot workflow."""
    return generate_trip_itinerary(request)


@router.post("/agent/generate", response_model=Itinerary)
def generate_trip_with_agent(request: TripRequest) -> Itinerary:
    """Generate structured itinerary using the 4-tool + Critic AI agent."""
    return generate_agent_trip_itinerary(request)


@router.post("/agent/generate/stream")
def stream_trip_with_agent(request: TripRequest) -> StreamingResponse:
    """Stream live agent tool/critic progress, metrics, and final Itinerary via SSE."""
    return _create_sse_response(
        lambda emit: generate_agent_trip_itinerary(request, on_event=emit)
    )


@router.post("/agent/chat", response_model=AgentChatResponse)
def chat_with_travel_agent(request: AgentChatRequest) -> AgentChatResponse:
    """Conversational travel agent endpoint (intake, clarification, 4-tool generation, and editing)."""
    return handle_agent_chat(request)


@router.post("/agent/chat/stream")
def stream_chat_with_travel_agent(request: AgentChatRequest) -> StreamingResponse:
    """Stream live conversational travel agent progress, metrics, and AgentChatResponse via SSE."""
    return _create_sse_response(
        lambda emit: handle_agent_chat(request, on_event=emit)
    )


@router.get("/agent/chat/{session_id}", response_model=AgentChatResponse)
def get_chat_session_detail(session_id: str) -> AgentChatResponse:
    """Reload an existing multi-turn chat session and its latest itinerary."""
    session_response = get_agent_chat_session(session_id)
    if session_response is None:
        raise HTTPException(status_code=404, detail="Chat session not found.")
    return session_response


@router.get("/agent/metrics")
def get_agent_metrics(limit: int = Query(default=20, ge=1, le=100)) -> dict[str, Any]:
    """Return agent observability metrics: latency, token usage, estimated USD cost, and tool counts."""
    return get_observability_summary(limit=limit)


@router.post("/edit", response_model=Itinerary)
def edit_trip(request: TripEditRequest) -> Itinerary:
    """Export updated itinerary based on user edit instructions."""
    try:
        return edit_trip_itinerary(request)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/save")
def save_trip(request: TripSaveRequest) -> dict[str, str]:
    """Save itinerary and return trip_id."""
    itinerary = (
        request.itinerary.model_copy(update={"trip_id": request.trip_id})
        if request.trip_id
        else request.itinerary
    )
    saved_trip_id = save_itinerary(itinerary, user_id=request.user_id)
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