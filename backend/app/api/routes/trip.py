from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse

from app.core.i18n import resolve_language
from app.schemas.auth import AuthUserProfile
from app.schemas.chat import AgentChatRequest, AgentChatResponse
from app.schemas.trip import (
    ApplyWeatherSwapsRequest,
    Itinerary,
    TripDetailResponse,
    TripEditRequest,
    TripListResponse,
    TripRequest,
    TripSaveRequest,
    WeatherReplanRequest,
    WeatherReplanResponse,
)
from app.services.auth import get_current_user_optional
from app.services.chat_service import get_agent_chat_session, handle_agent_chat
from app.services.demo_service import get_demo_itinerary, list_demo_trips
from app.services.observability_service import get_observability_summary
from app.services.quota_service import (
    enforce_and_consume_chat_quota,
    enforce_and_consume_plan_quota,
    extract_client_ip,
    get_quota_status,
)
from app.services.storage_service import (
    delete_itinerary_by_trip_id,
    get_itinerary_by_trip_id,
    list_saved_itineraries,
    save_itinerary,
)
from app.services.stream_service import create_sse_response
from app.services.trip_service import (
    apply_weather_swaps,
    edit_trip_itinerary,
    generate_agent_trip_itinerary,
    generate_trip_itinerary,
    replan_day_for_weather,
)

router = APIRouter(prefix="/trip", tags=["trip"])


def _quota_subject(
    http_request: Request,
    current_user: AuthUserProfile | None,
) -> str:
    if current_user is not None:
        return f"user:{current_user.user_id}"
    return extract_client_ip(http_request)


def _with_request_context(
    payload,
    http_request: Request,
    current_user: AuthUserProfile | None,
):
    """Resolve language and enforce authenticated user_id isolation when signed in."""
    resolved = resolve_language(
        getattr(payload, "language", None),
        http_request.headers.get("accept-language"),
    )
    updates: dict[str, Any] = {"language": resolved}
    if current_user is not None and hasattr(payload, "user_id"):
        updates["user_id"] = current_user.user_id
    return payload.model_copy(update=updates)


@router.get("", response_model=TripListResponse)
def list_trips(
    user_id: str | None = Query(default=None, description="Optional user ID filter"),
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> TripListResponse:
    """Return the saved itinerary summary list."""
    effective_user_id = current_user.user_id if current_user is not None else user_id
    return list_saved_itineraries(user_id=effective_user_id)


# --- Zero-token Instant Demos & Quota Status (MUST stay above GET /{trip_id}) ---


@router.get("/demos")
def list_instant_demos() -> dict[str, Any]:
    """Return the 3 pre-cached Instant Demo trip cards (0 tokens, no quota consumed)."""
    items = list_demo_trips()
    return {"total": len(items), "items": items}


@router.get("/demos/{demo_id}", response_model=Itinerary)
def get_instant_demo(demo_id: str) -> Itinerary:
    """Return a complete pre-cached Instant Demo Itinerary (0 tokens, no quota consumed)."""
    itinerary = get_demo_itinerary(demo_id)
    if itinerary is None:
        raise HTTPException(status_code=404, detail="Demo itinerary not found.")
    return itinerary


@router.get("/quota")
def read_quota_status(
    http_request: Request,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> dict[str, Any]:
    """Return remaining free daily plans, hourly chat limit, and global kill-switch status."""
    return get_quota_status(_quota_subject(http_request, current_user))


# --- Quota-Protected AI Planning & Editing Endpoints ---


@router.post("/generate", response_model=Itinerary)
def generate_trip(
    request: TripRequest,
    http_request: Request,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> Itinerary:
    """Generate structured itinerary using the standard single-shot workflow."""
    enforce_and_consume_plan_quota(_quota_subject(http_request, current_user))
    return generate_trip_itinerary(_with_request_context(request, http_request, current_user))


@router.post("/agent/generate", response_model=Itinerary)
def generate_trip_with_agent(
    request: TripRequest,
    http_request: Request,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> Itinerary:
    """Generate structured itinerary using the 5-tool + Critic AI agent."""
    enforce_and_consume_plan_quota(_quota_subject(http_request, current_user))
    return generate_agent_trip_itinerary(
        _with_request_context(request, http_request, current_user)
    )


@router.post("/agent/generate/stream")
def stream_trip_with_agent(
    request: TripRequest,
    http_request: Request,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> StreamingResponse:
    enforce_and_consume_plan_quota(_quota_subject(http_request, current_user))
    localized_req = _with_request_context(request, http_request, current_user)
    return create_sse_response(
        lambda emit: generate_agent_trip_itinerary(localized_req, on_event=emit)
    )


@router.post("/agent/chat", response_model=AgentChatResponse)
def chat_with_travel_agent(
    request: AgentChatRequest,
    http_request: Request,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> AgentChatResponse:
    subject = _quota_subject(http_request, current_user)
    enforce_and_consume_chat_quota(subject)
    localized_req = _with_request_context(request, http_request, current_user)
    return handle_agent_chat(localized_req, client_ip=subject)


@router.post("/agent/chat/stream")
def stream_chat_with_travel_agent(
    request: AgentChatRequest,
    http_request: Request,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> StreamingResponse:
    subject = _quota_subject(http_request, current_user)
    enforce_and_consume_chat_quota(subject)
    localized_req = _with_request_context(request, http_request, current_user)
    return create_sse_response(
        lambda emit: handle_agent_chat(localized_req, on_event=emit, client_ip=subject)
    )


@router.get("/agent/chat/{session_id}", response_model=AgentChatResponse)
def get_chat_session_detail(
    session_id: str,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> AgentChatResponse:
    """Reload an existing multi-turn chat session and its latest itinerary."""
    _ = current_user
    session_response = get_agent_chat_session(session_id)
    if session_response is None:
        raise HTTPException(status_code=404, detail="Chat session not found.")
    return session_response


@router.get("/agent/metrics")
def get_agent_metrics(limit: int = Query(default=20, ge=1, le=100)) -> dict[str, Any]:
    """Return agent observability metrics: latency, token usage, estimated USD cost, and tool counts."""
    return get_observability_summary(limit=limit)


@router.post("/edit", response_model=Itinerary)
def edit_trip(
    request: TripEditRequest,
    http_request: Request,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> Itinerary:
    """Export updated itinerary based on user edit instructions."""
    enforce_and_consume_chat_quota(_quota_subject(http_request, current_user))
    try:
        return edit_trip_itinerary(_with_request_context(request, http_request, current_user))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/save")
def save_trip(
    request: TripSaveRequest,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> dict[str, str]:
    """Save itinerary and return trip_id."""
    itinerary = (
        request.itinerary.model_copy(update={"trip_id": request.trip_id})
        if request.trip_id
        else request.itinerary
    )
    effective_user_id = current_user.user_id if current_user is not None else request.user_id
    saved_trip_id = save_itinerary(itinerary, user_id=effective_user_id)
    return {
        "message": "Trip itinerary saved successfully.",
        "trip_id": saved_trip_id,
    }


@router.get("/{trip_id}", response_model=TripDetailResponse)
def get_trip_detail(
    trip_id: str,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> TripDetailResponse:
    """Query saved itinerary by trip_id."""
    trip_detail = get_itinerary_by_trip_id(trip_id)
    if trip_detail is None:
        raise HTTPException(status_code=404, detail="Trip not found.")
    if (
        current_user is not None
        and trip_detail.user_id is not None
        and trip_detail.user_id != current_user.user_id
    ):
        raise HTTPException(
            status_code=403,
            detail="Authenticated user cannot access another user's trip.",
        )
    return trip_detail


@router.post("/{trip_id}/replan-weather", response_model=WeatherReplanResponse)
def replan_weather(
    trip_id: str,
    request: WeatherReplanRequest,
    http_request: Request,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> WeatherReplanResponse:
    enforce_and_consume_chat_quota(_quota_subject(http_request, current_user))
    resolved_lang = resolve_language(
        request.language,
        http_request.headers.get("accept-language"),
    )
    localized_req = request.model_copy(update={"language": resolved_lang})
    owner_user_id = current_user.user_id if current_user is not None else None
    try:
        return replan_day_for_weather(trip_id, localized_req, owner_user_id=owner_user_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/{trip_id}/apply-weather-swaps", response_model=Itinerary)
def apply_trip_weather_swaps(
    trip_id: str,
    request: ApplyWeatherSwapsRequest,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> Itinerary:
    owner_user_id = current_user.user_id if current_user is not None else None
    try:
        return apply_weather_swaps(trip_id, request, owner_user_id=owner_user_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/{trip_id}")
def delete_trip(
    trip_id: str,
    current_user: AuthUserProfile | None = Depends(get_current_user_optional),
) -> dict[str, str]:
    """Delete saved itinerary by trip_id."""
    if current_user is not None:
        existing = get_itinerary_by_trip_id(trip_id)
        if existing is None:
            raise HTTPException(status_code=404, detail="Trip not found.")
        if existing.user_id is not None and existing.user_id != current_user.user_id:
            raise HTTPException(
                status_code=403,
                detail="Authenticated user cannot delete another user's trip.",
            )

    deleted = delete_itinerary_by_trip_id(trip_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Trip not found.")
    return {
        "message": "Trip itinerary deleted successfully.",
        "trip_id": trip_id,
    }
