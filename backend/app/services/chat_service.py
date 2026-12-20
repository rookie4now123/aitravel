from __future__ import annotations

from datetime import date as DateType, datetime, timedelta, timezone
import math
from uuid import uuid4

from pydantic import ValidationError

from app.agents.chat_intake_agent import ChatTurnAnalysis, analyze_chat_turn
from app.agents.travel_agent import EventCallback
from app.core.config import LLM_MODEL
from app.core.i18n import get_chat_message, resolve_language
from app.schemas.chat import (
    AgentChatRequest,
    AgentChatResponse,
    ChatMessageItem,
    TripSlots,
)
from app.schemas.trip import DestinationStop, MAX_TRIP_DAYS, TripEditRequest, TripRequest
from app.services.chat_storage_service import (
    ChatSessionState,
    get_chat_session,
    save_chat_session,
)
from app.services.observability_service import AgentRunTracker, record_run
from app.services.quota_service import enforce_and_consume_plan_quota
from app.services.trip_service import (
    edit_trip_itinerary,
    generate_agent_trip_itinerary,
)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _append_unique(items: list[str], new_items: list[str]) -> list[str]:
    result = list(items)
    seen = {item.strip().lower() for item in result if item.strip()}
    for item in new_items:
        cleaned = item.strip()
        if cleaned and cleaned.lower() not in seen:
            result.append(cleaned)
            seen.add(cleaned.lower())
    return result


def _merge_slots(slots: TripSlots, analysis: ChatTurnAnalysis) -> TripSlots:
    """Merge newly extracted fields from this turn into the session's accumulated slots."""
    updated = slots.model_copy(deep=True)

    if analysis.origin and analysis.origin.strip():
        updated.origin = analysis.origin.strip()

    if analysis.destinations:
        cleaned_stops = [
            DestinationStop(city=s.city.strip(), days=s.days)
            for s in analysis.destinations
            if s.city and s.city.strip()
        ]
        if cleaned_stops:
            updated.destinations = cleaned_stops
            updated.destination = " → ".join(s.city for s in cleaned_stops)
    elif analysis.destination and analysis.destination.strip():
        raw_dest = analysis.destination.strip()
        if "→" in raw_dest or "->" in raw_dest:
            parts = [p.strip() for p in raw_dest.replace("->", "→").split("→") if p.strip()]
            if parts:
                updated.destinations = [DestinationStop(city=p) for p in parts]
                updated.destination = " → ".join(parts)
        elif len(updated.destinations) <= 1:
            updated.destination = raw_dest
            updated.destinations = [DestinationStop(city=raw_dest)]

    if analysis.return_to_origin is not None:
        updated.return_to_origin = analysis.return_to_origin
    if analysis.intercity_transport is not None:
        updated.intercity_transport = analysis.intercity_transport

    if analysis.start_date and analysis.start_date.strip():
        updated.start_date = analysis.start_date.strip()
    if analysis.end_date and analysis.end_date.strip():
        updated.end_date = analysis.end_date.strip()
    if analysis.duration_days is not None:
        updated.duration_days = analysis.duration_days

    # Auto-derive end_date (or refresh stale end_date when start_date/duration/stops change without explicit end_date)
    stops_with_all_days = bool(updated.destinations and all(s.days is not None for s in updated.destinations))
    explicit_end_date = bool(analysis.end_date and analysis.end_date.strip())
    should_recompute_end_date = not updated.end_date or (
        not explicit_end_date
        and (
            analysis.duration_days is not None
            or bool(analysis.destinations and stops_with_all_days)
            or bool(analysis.start_date and analysis.start_date.strip())
        )
    )
    if updated.start_date and should_recompute_end_date:
        if analysis.duration_days is not None:
            inferred_days = analysis.duration_days
        elif stops_with_all_days and (analysis.destinations or updated.duration_days is None):
            inferred_days = sum(int(s.days) for s in updated.destinations if s.days is not None)
        else:
            inferred_days = updated.duration_days

        if inferred_days and inferred_days >= 1:
            try:
                start_dt = DateType.fromisoformat(updated.start_date)
                updated.end_date = (start_dt + timedelta(days=inferred_days - 1)).isoformat()
                updated.duration_days = inferred_days
            except ValueError:
                pass

    if analysis.travelers is not None and analysis.travelers >= 1:
        updated.travelers = analysis.travelers
    if analysis.budget is not None and analysis.budget > 0:
        updated.budget = analysis.budget
    if analysis.preferences:
        updated.preferences = _append_unique(updated.preferences, analysis.preferences)
    if analysis.pace and analysis.pace.strip():
        updated.pace = analysis.pace.strip().lower()
    if analysis.dietary_preferences:
        updated.dietary_preferences = _append_unique(
            updated.dietary_preferences,
            analysis.dietary_preferences,
        )
    if analysis.hotel_level and analysis.hotel_level.strip():
        updated.hotel_level = analysis.hotel_level.strip()
    if analysis.special_notes and analysis.special_notes.strip():
        note = analysis.special_notes.strip()
        if not updated.special_notes:
            updated.special_notes = note
        elif note.lower() not in updated.special_notes.lower():
            updated.special_notes = f"{updated.special_notes}; {note}"
    if analysis.outbound_transit_hint and analysis.outbound_transit_hint.strip():
        updated.outbound_transit_hint = analysis.outbound_transit_hint.strip()
    if analysis.return_transit_hint and analysis.return_transit_hint.strip():
        updated.return_transit_hint = analysis.return_transit_hint.strip()

    return updated


def _validate_mandatory_slots(slots: TripSlots) -> tuple[list[str], str | None]:
    """
    Validate mandatory fields: destination, dates (start_date + end_date), travelers, and budget.
    Returns (missing_mandatory_list, date_error_message_or_none).
    """
    missing: list[str] = []
    date_error: str | None = None

    if not slots.destinations and (not slots.destination or not slots.destination.strip()):
        missing.append("destination")

    if not slots.start_date or not slots.end_date:
        missing.append("dates")
    else:
        try:
            start_dt = DateType.fromisoformat(slots.start_date)
            end_dt = DateType.fromisoformat(slots.end_date)
        except ValueError:
            missing.append("dates")
            date_error = "I couldn't recognize the exact travel dates."
        else:
            if end_dt < start_dt:
                missing.append("dates")
                date_error = (
                    f"The end date ({end_dt.isoformat()}) is earlier than the start date ({start_dt.isoformat()})."
                )
            elif (end_dt - start_dt).days + 1 > MAX_TRIP_DAYS:
                day_count = (end_dt - start_dt).days + 1
                missing.append("dates")
                date_error = (
                    f"Trips currently support up to {MAX_TRIP_DAYS} days (requested {day_count} days)."
                )

    if slots.travelers is None or slots.travelers < 1:
        missing.append("travelers")

    if slots.budget is None or slots.budget <= 0:
        missing.append("budget")

    return missing, date_error


def _build_missing_mandatory_message(
    slots: TripSlots,
    missing: list[str],
    date_error: str | None = None,
    lang: str = "en",
) -> str:
    sep = "、" if lang == "ja" else ", "
    if date_error:
        other_missing = [f for f in missing if f != "dates"]
        if other_missing:
            missing_text = sep.join(
                get_chat_message(lang, f"missing_field_{field}")
                for field in other_missing
            )
            return get_chat_message(
                lang,
                "date_error_with_missing",
                date_error=date_error,
                missing_fields=missing_text,
            )
        return get_chat_message(lang, "date_error", date_error=date_error)

    if set(missing) >= {"destination", "dates", "travelers", "budget"}:
        return get_chat_message(lang, "missing_all")

    missing_text = sep.join(
        get_chat_message(lang, f"missing_field_{field}") for field in missing
    )
    dest_label = slots.destination or " → ".join(s.city for s in slots.destinations)
    if dest_label and slots.start_date and slots.end_date and "dates" not in missing:
        return get_chat_message(
            lang,
            "missing_fields_with_trip",
            destination=dest_label,
            start_date=slots.start_date,
            end_date=slots.end_date,
            missing_fields=missing_text,
        )

    if dest_label:
        duration_hint = f" ({slots.duration_days})" if slots.duration_days else ""
        return get_chat_message(
            lang,
            "missing_fields_with_destination",
            destination=dest_label,
            duration_hint=duration_hint,
            missing_fields=missing_text,
        )

    return get_chat_message(lang, "missing_fields", missing_fields=missing_text)


def _build_optional_preferences_question(slots: TripSlots, lang: str = "en") -> str:
    """Ask once about missing optional style details (views/sunshine/food, pace)."""
    missing_hints: list[str] = []
    if not slots.preferences and not slots.special_notes and not slots.dietary_preferences:
        missing_hints.append(get_chat_message(lang, "hint_views_food"))
    if not slots.pace:
        missing_hints.append(get_chat_message(lang, "hint_pace"))

    sep = "、" if lang == "ja" else ", "
    hints_text = (
        sep.join(missing_hints)
        if missing_hints
        else get_chat_message(lang, "hint_views_food")
    )
    dest_label = slots.destination or " → ".join(s.city for s in slots.destinations)
    return get_chat_message(
        lang,
        "ask_optional",
        destination=dest_label,
        start_date=slots.start_date,
        end_date=slots.end_date,
        hints=hints_text,
    )


def _slots_to_trip_request(
    slots: TripSlots,
    user_id: str | None = None,
    guest_memories: list[str] | None = None,
    language: str = "en",
) -> TripRequest:
    """Convert validated TripSlots into a TripRequest with sensible defaults for optional fields."""
    dest_label = slots.destination or " → ".join(s.city for s in slots.destinations)
    assert dest_label and slots.start_date and slots.end_date

    start_dt = DateType.fromisoformat(slots.start_date)
    end_dt = DateType.fromisoformat(slots.end_date)
    day_count = max((end_dt - start_dt).days + 1, 1)

    travelers = slots.travelers or 2
    rooms = max(math.ceil(travelers / 2), 1)
    default_budget = float(day_count * (140 * rooms + 70 * travelers))
    budget = slots.budget if slots.budget is not None else default_budget

    return TripRequest(
        origin=slots.origin,
        destination=dest_label,
        destinations=list(slots.destinations),
        return_to_origin=slots.return_to_origin,
        intercity_transport=slots.intercity_transport,
        start_date=start_dt,
        end_date=end_dt,
        travelers=travelers,
        budget=budget,
        preferences=list(slots.preferences),
        pace=slots.pace or "moderate",
        dietary_preferences=list(slots.dietary_preferences),
        hotel_level=slots.hotel_level or "Comfortable",
        special_notes=slots.special_notes,
        user_id=user_id,
        guest_memories=list(guest_memories or []),
        outbound_transit_hint=slots.outbound_transit_hint,
        return_transit_hint=slots.return_transit_hint,
        language=language,
    )


def get_agent_chat_session(session_id: str) -> AgentChatResponse | None:
    """Retrieve an existing chat session snapshot for reloading UI state."""
    state = get_chat_session(session_id)
    if state is None:
        return None

    missing, _ = _validate_mandatory_slots(state.slots)
    last_assistant = next(
        (m.content for m in reversed(state.history) if m.role == "assistant"),
        "",
    )
    status = "itinerary_ready" if state.itinerary is not None else "needs_clarification"
    lang = resolve_language(state.itinerary.language if state.itinerary else "en")
    return AgentChatResponse(
        session_id=state.session_id,
        status=status,
        assistant_message=last_assistant,
        missing_mandatory=missing,
        awaiting_optional_preferences=(
            state.itinerary is None and not missing and state.asked_optional_preferences
        ),
        extracted_slots=state.slots,
        itinerary=state.itinerary,
        history=state.history,
        language=lang,
    )


def handle_agent_chat(
    request: AgentChatRequest,
    on_event: EventCallback | None = None,
    client_ip: str | None = None,
) -> AgentChatResponse:
    """Process one turn of multi-language conversational travel planning, editing, or Q&A."""
    lang = resolve_language(request.language)
    session_id = (request.session_id or "").strip() or f"chat_{uuid4().hex[:12]}"
    state = get_chat_session(session_id) or ChatSessionState(session_id=session_id)

    tracker = AgentRunTracker(
        endpoint="agent_chat",
        model=LLM_MODEL,
        destination=state.slots.destination,
    )

    def _finish(response: AgentChatResponse) -> AgentChatResponse:
        tracker.destination = state.slots.destination or (
            response.itinerary.destination if response.itinerary else None
        )
        metrics = tracker.finalize()
        record_run(metrics)
        if response.itinerary is not None:
            metric_note = (
                f"[Agent Metrics] run={metrics.run_id}, duration={metrics.total_duration_ms}ms, "
                f"llm_calls={metrics.llm_call_count}, tools={metrics.tool_call_count}, "
                f"tokens={metrics.total_tokens}, est_cost=${metrics.estimated_cost_usd:.5f}"
            )
            response.itinerary.source_notes.append(metric_note)
        if on_event is not None:
            on_event("metrics", metrics.model_dump(mode="json"))
        return response

    if request.current_itinerary is not None and state.itinerary is None:
        state.itinerary = request.current_itinerary
        if not state.slots.destination:
            state.slots.destination = request.current_itinerary.destination
        if not state.slots.origin and request.current_itinerary.origin:
            state.slots.origin = request.current_itinerary.origin
        if not state.slots.destinations and request.current_itinerary.destinations:
            state.slots.destinations = [
                DestinationStop(city=c.strip())
                for c in request.current_itinerary.destinations
                if c.strip()
            ]

    user_text = request.message.strip()
    if on_event is not None:
        on_event(
            "progress",
            {
                "stage": "intake",
                "message": "Understanding your travel request...",
                "elapsed_ms": tracker.elapsed_ms(),
            },
        )

    analysis = analyze_chat_turn(
        user_message=user_text,
        current_slots=state.slots,
        history=state.history,
        current_itinerary=state.itinerary,
        asked_optional_preferences=state.asked_optional_preferences,
        tracker=tracker,
        language=lang,
    )

    state.history.append(
        ChatMessageItem(role="user", content=user_text, created_at=_now_iso())
    )

    # Case A: Question about the already-generated itinerary
    if analysis.intent == "question" and state.itinerary is not None:
        reply = analysis.direct_reply or get_chat_message(
            lang,
            "question_fallback",
            destination=state.itinerary.destination,
        )
        state.history.append(
            ChatMessageItem(role="assistant", content=reply, created_at=_now_iso())
        )
        save_chat_session(state)
        return _finish(
            AgentChatResponse(
                session_id=state.session_id,
                status="answered",
                assistant_message=reply,
                missing_mandatory=[],
                awaiting_optional_preferences=False,
                extracted_slots=state.slots,
                itinerary=state.itinerary,
                history=state.history,
                language=lang,
            )
        )

    # Case B: Edit the already-generated itinerary -> automatic handoff to Day Editor
    if analysis.intent == "edit_itinerary" and state.itinerary is not None:
        edit_instruction = analysis.edit_instruction or user_text
        if on_event is not None:
            on_event(
                "progress",
                {
                    "stage": "editing",
                    "message": f"Updating itinerary ({analysis.edit_scope or 'target day'})...",
                    "elapsed_ms": tracker.elapsed_ms(),
                },
            )
        updated_itinerary = edit_trip_itinerary(
            TripEditRequest(
                trip_id=state.itinerary.trip_id,
                current_itinerary=state.itinerary,
                user_instruction=edit_instruction,
                edit_scope=analysis.edit_scope,
                language=lang,
            ),
            tracker=tracker,
        )
        state.itinerary = updated_itinerary
        scope_text = f" ({analysis.edit_scope.replace('_', ' ').title()})" if analysis.edit_scope else ""
        reply = get_chat_message(
            lang,
            "itinerary_updated",
            destination=updated_itinerary.destination,
            scope=scope_text,
            instruction=edit_instruction,
            budget=updated_itinerary.estimated_budget,
        )
        state.history.append(
            ChatMessageItem(role="assistant", content=reply, created_at=_now_iso())
        )
        save_chat_session(state)
        return _finish(
            AgentChatResponse(
                session_id=state.session_id,
                status="itinerary_updated",
                assistant_message=reply,
                missing_mandatory=[],
                awaiting_optional_preferences=False,
                extracted_slots=state.slots,
                itinerary=state.itinerary,
                history=state.history,
                language=lang,
            )
        )

    # Case C: Starting a brand-new trip -> reset previous slots & itinerary
    if analysis.intent == "new_trip":
        state.slots = TripSlots()
        state.itinerary = None
        state.asked_optional_preferences = False

    state.slots = _merge_slots(state.slots, analysis)

    # Rule 1: Destination and Dates are mandatory
    missing_mandatory, date_error = _validate_mandatory_slots(state.slots)
    if missing_mandatory:
        reply = _build_missing_mandatory_message(
            state.slots,
            missing_mandatory,
            date_error=date_error,
            lang=lang,
        )
        state.history.append(
            ChatMessageItem(role="assistant", content=reply, created_at=_now_iso())
        )
        save_chat_session(state)
        return _finish(
            AgentChatResponse(
                session_id=state.session_id,
                status="needs_clarification",
                assistant_message=reply,
                missing_mandatory=missing_mandatory,
                awaiting_optional_preferences=False,
                extracted_slots=state.slots,
                itinerary=state.itinerary,
                history=state.history,
                language=lang,
            )
        )

    # Rule 2: Ask once for optional style preferences if none are provided
    has_style_prefs = bool(
        state.slots.preferences
        or state.slots.dietary_preferences
        or state.slots.special_notes
        or state.slots.pace
    )
    if (
        not has_style_prefs
        and not state.asked_optional_preferences
        and not analysis.user_declined_optional_preferences
    ):
        state.asked_optional_preferences = True
        reply = _build_optional_preferences_question(state.slots, lang=lang)
        state.history.append(
            ChatMessageItem(role="assistant", content=reply, created_at=_now_iso())
        )
        save_chat_session(state)
        return _finish(
            AgentChatResponse(
                session_id=state.session_id,
                status="needs_clarification",
                assistant_message=reply,
                missing_mandatory=[],
                awaiting_optional_preferences=True,
                extracted_slots=state.slots,
                itinerary=state.itinerary,
                history=state.history,
                language=lang,
            )
        )

    # Rule 3: Build TripRequest and run the 5-Tool + Critic AI Agent
    try:
        trip_request = _slots_to_trip_request(
            state.slots,
            user_id=request.user_id,
            guest_memories=request.guest_memories,
            language=lang,
        )
    except ValidationError as exc:
        reply = get_chat_message(lang, "validation_error", error=exc.errors()[0]["msg"])
        state.history.append(
            ChatMessageItem(role="assistant", content=reply, created_at=_now_iso())
        )
        save_chat_session(state)
        return _finish(
            AgentChatResponse(
                session_id=state.session_id,
                status="needs_clarification",
                assistant_message=reply,
                missing_mandatory=["dates"],
                awaiting_optional_preferences=False,
                extracted_slots=state.slots,
                itinerary=state.itinerary,
                history=state.history,
                language=lang,
            )
        )

    if client_ip:
        enforce_and_consume_plan_quota(client_ip, consume_global=False)

    itinerary = generate_agent_trip_itinerary(
        trip_request,
        on_event=on_event,
        tracker=tracker,
    )
    state.itinerary = itinerary
    state.slots.travelers = trip_request.travelers
    state.slots.budget = trip_request.budget
    state.slots.pace = trip_request.pace
    state.slots.hotel_level = trip_request.hotel_level

    day_count = len(itinerary.days)
    reply = get_chat_message(
        lang,
        "itinerary_ready",
        day_count=day_count,
        destination=itinerary.destination,
        start_date=trip_request.start_date.isoformat(),
        end_date=trip_request.end_date.isoformat(),
        budget=itinerary.estimated_budget,
        travelers=trip_request.travelers,
    )
    state.history.append(
        ChatMessageItem(role="assistant", content=reply, created_at=_now_iso())
    )
    save_chat_session(state)

    return _finish(
        AgentChatResponse(
            session_id=state.session_id,
            status="itinerary_ready",
            assistant_message=reply,
            missing_mandatory=[],
            awaiting_optional_preferences=False,
            extracted_slots=state.slots,
            itinerary=itinerary,
            history=state.history,
            language=lang,
        )
    )