from __future__ import annotations

import concurrent.futures
import json
import logging
import math
import time
from typing import Any, Callable

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage

from app.agents.leg_hydration import hydrate_intercity_legs, record_verified_route
from app.agents.parsers import (
    AgentDayDraft,
    AgentIntercityLegDraft,
    AgentMealDraft,
    AgentPlannerDraft,
    AgentSpotDraft,
    ItineraryCritique,
    invoke_structured,
    repair_empty_days_if_needed,
)
from app.agents.prompts.travel_prompts import (
    build_critic_prompts,
    build_finalization_prompt,
    build_planner_human_prompt,
    build_planner_system_prompt,
    build_revision_prompt,
)
from app.agents.tools.intercity_tool import plan_intercity_route
from app.agents.tools.local_guide_tool import search_local_guide
from app.agents.tools.places_tool import search_places
from app.agents.tools.weather_tool import fetch_weather_forecast
from app.agents.tools.wikivoyage_tool import fetch_wikivoyage_guide
from app.core.config import (
    AGENT_TOOL_MAX_WORKERS,
    AGENT_TOOL_TIMEOUT_SECONDS,
    GOOGLE_CLOUD_LOCATION,
    GOOGLE_CLOUD_PROJECT,
    LLM_API_KEY,
    LLM_BASE_URL,
    LLM_MAX_RETRIES,
    LLM_MODEL,
    LLM_TIMEOUT_SECONDS,
    LLM_USE_VERTEXAI,
    resolve_vertex_credentials,
)
from app.core.i18n import get_language_name, resolve_language
from app.schemas.trip import TripRequest
from app.services.observability_service import AgentRunTracker

logger = logging.getLogger(__name__)

EventCallback = Callable[[str, dict[str, Any]], None]

AGENT_TOOLS = [
    fetch_weather_forecast,
    search_local_guide,
    fetch_wikivoyage_guide,
    search_places,
    plan_intercity_route,
]
TOOLS_BY_NAME = {t.name: t for t in AGENT_TOOLS}
MAX_TOOL_ITERATIONS = 12
MAX_REVISION_ROUNDS = 1

TOOL_PROGRESS_LABELS = {
    "fetch_weather_forecast": "Checking live weather forecast",
    "search_local_guide": "Searching curated local travel guides",
    "fetch_wikivoyage_guide": "Fetching live Wikivoyage travel guide",
    "search_places": "Verifying real venues and restaurants",
    "plan_intercity_route": "Planning inter-city transport & route feasibility",
}


def emit_event(
    on_event: EventCallback | None,
    event_type: str,
    payload: dict[str, Any],
    tracker: AgentRunTracker | None = None,
) -> None:
    if on_event is None:
        return
    enriched = dict(payload)
    if tracker is not None:
        enriched.setdefault("elapsed_ms", tracker.elapsed_ms())
    try:
        on_event(event_type, enriched)
    except Exception:
        pass


def build_chat_llm(
    *,
    llm_model: str | None = None,
    llm_use_vertexai: bool | None = None,
    google_cloud_project: str | None = None,
    google_cloud_location: str | None = None,
    llm_api_key: str | None = None,
    llm_base_url: str | None = None,
    llm_timeout_seconds: int | None = None,
    llm_max_retries: int | None = None,
):
    """Create ChatGoogleGenerativeAI instance using Vertex AI or API key."""
    try:
        from langchain_google_genai import ChatGoogleGenerativeAI
    except ImportError:
        logger.warning("langchain-google-genai is not installed.")
        return None

    use_vertex = LLM_USE_VERTEXAI if llm_use_vertexai is None else llm_use_vertexai
    project = GOOGLE_CLOUD_PROJECT if google_cloud_project is None else google_cloud_project
    location = GOOGLE_CLOUD_LOCATION if google_cloud_location is None else google_cloud_location
    api_key = LLM_API_KEY if llm_api_key is None else llm_api_key
    model = LLM_MODEL if llm_model is None else llm_model
    base_url = LLM_BASE_URL if llm_base_url is None else llm_base_url
    timeout_s = LLM_TIMEOUT_SECONDS if llm_timeout_seconds is None else llm_timeout_seconds
    max_retries = LLM_MAX_RETRIES if llm_max_retries is None else llm_max_retries

    if use_vertex and project and resolve_vertex_credentials():
        try:
            return ChatGoogleGenerativeAI(
                model=model,
                temperature=0.3,
                vertexai=True,
                project=project,
                location=location or "global",
                timeout=timeout_s,
                max_retries=max_retries,
            )
        except Exception as exc:
            logger.warning("Vertex AI initialization failed: %s", exc)

    if api_key:
        try:
            return ChatGoogleGenerativeAI(
                model=model,
                temperature=0.3,
                api_key=api_key,
                base_url=base_url or None,
                timeout=timeout_s,
                max_retries=max_retries,
            )
        except Exception as exc:
            logger.warning("Gemini API key initialization failed: %s", exc)

    return None


def execute_tool_call(tool_name: str, tool_args: dict) -> tuple[str, bool]:
    """Safely execute a registered agent tool and return (json_output, ok)."""
    selected_tool = TOOLS_BY_NAME.get(tool_name)
    if selected_tool is None:
        return json.dumps({"error": f"Unknown tool: {tool_name}"}), False

    try:
        result = selected_tool.invoke(tool_args)
        output = result if isinstance(result, str) else json.dumps(result, ensure_ascii=False)
        return output, True
    except Exception as exc:
        return json.dumps({"error": f"Tool '{tool_name}' failed: {exc}"}), False


def _format_tool_detail_hint(tool_name: str, tool_args: dict[str, Any]) -> str:
    if tool_name == "plan_intercity_route":
        return f" ({tool_args.get('from_city', '')} → {tool_args.get('to_city', '')})"
    if tool_args.get("city"):
        return f" ({tool_args.get('city')})"
    return ""


def execute_tool_batch(
    tool_calls: list[dict[str, Any]],
    *,
    step_index: int = 0,
    tool_executor: Callable[[str, dict], tuple[str, bool]] = execute_tool_call,
    on_event: EventCallback | None = None,
    tracker: AgentRunTracker | None = None,
    timeout_seconds: float | None = None,
    max_workers: int | None = None,
) -> list[dict[str, Any]]:
    """
    Execute a batch of LLM tool calls concurrently with per-tool deadline handling.
    Returns results ordered by original call index so ToolMessages stay deterministic.
    """
    if not tool_calls:
        return []

    effective_timeout = (
        float(timeout_seconds) if timeout_seconds is not None else AGENT_TOOL_TIMEOUT_SECONDS
    )
    effective_workers = max(
        1,
        min(
            max_workers if max_workers is not None else AGENT_TOOL_MAX_WORKERS,
            len(tool_calls),
        ),
    )

    prepared: list[tuple[int, str, str, dict[str, Any], str, str]] = []
    for idx, call in enumerate(tool_calls):
        tool_name = str(call.get("name", ""))
        tool_args = call.get("args") if isinstance(call.get("args"), dict) else {}
        tool_id = str(call.get("id") or f"call_{step_index}_{idx}_{tool_name}")
        friendly_label = TOOL_PROGRESS_LABELS.get(tool_name, f"Running {tool_name}")
        detail_hint = _format_tool_detail_hint(tool_name, tool_args)

        emit_event(
            on_event,
            "progress",
            {
                "stage": "tool_start",
                "tool": tool_name,
                "args": tool_args,
                "message": f"{friendly_label}{detail_hint}...",
            },
            tracker=tracker,
        )
        prepared.append((idx, tool_id, tool_name, tool_args, friendly_label, detail_hint))

    def _run_one(name: str, args: dict[str, Any]) -> tuple[str, bool, int]:
        t0 = time.monotonic()
        output, ok = tool_executor(name, args)
        elapsed = int(round((time.monotonic() - t0) * 1000))
        return output, ok, elapsed

    results_by_idx: dict[int, dict[str, Any]] = {}
    batch_start = time.monotonic()
    deadline = batch_start + max(0.01, effective_timeout)

    # Do not use `with ThreadPoolExecutor` so timed-out threads never block shutdown.
    executor = concurrent.futures.ThreadPoolExecutor(max_workers=effective_workers)
    try:
        future_meta: dict[concurrent.futures.Future, tuple[int, str, str, dict[str, Any], str, str]] = {}
        for item in prepared:
            idx, tool_id, tool_name, tool_args, friendly_label, detail_hint = item
            fut = executor.submit(_run_one, tool_name, tool_args)
            future_meta[fut] = item

        pending: set[concurrent.futures.Future] = set(future_meta.keys())
        while pending:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            done, pending = concurrent.futures.wait(
                pending,
                timeout=remaining,
                return_when=concurrent.futures.FIRST_COMPLETED,
            )
            if not done:
                break
            for fut in done:
                idx, tool_id, tool_name, tool_args, friendly_label, detail_hint = future_meta[fut]
                try:
                    tool_output, ok, tool_ms = fut.result()
                except Exception as exc:
                    tool_output = json.dumps({"error": f"Tool '{tool_name}' failed: {exc}"})
                    ok = False
                    tool_ms = int(round((time.monotonic() - batch_start) * 1000))

                if tracker is not None:
                    tracker.record_tool_call(tool_name, tool_args, tool_ms, ok=ok)

                emit_event(
                    on_event,
                    "progress",
                    {
                        "stage": "tool_end",
                        "tool": tool_name,
                        "duration_ms": tool_ms,
                        "ok": ok,
                        "message": f"{friendly_label}{detail_hint} completed ({tool_ms} ms).",
                    },
                    tracker=tracker,
                )
                results_by_idx[idx] = {
                    "idx": idx,
                    "tool_id": tool_id,
                    "tool_name": tool_name,
                    "tool_args": tool_args,
                    "output": tool_output,
                    "ok": ok,
                    "duration_ms": tool_ms,
                }

        for fut in pending:
            fut.cancel()
            idx, tool_id, tool_name, tool_args, friendly_label, detail_hint = future_meta[fut]
            tool_ms = int(round((time.monotonic() - batch_start) * 1000))
            tool_output = json.dumps(
                {"error": f"Tool '{tool_name}' timed out after {effective_timeout:.1f}s"}
            )
            if tracker is not None:
                tracker.record_tool_call(tool_name, tool_args, tool_ms, ok=False)
            emit_event(
                on_event,
                "progress",
                {
                    "stage": "tool_end",
                    "tool": tool_name,
                    "duration_ms": tool_ms,
                    "ok": False,
                    "message": f"{friendly_label}{detail_hint} timed out ({tool_ms} ms).",
                },
                tracker=tracker,
            )
            results_by_idx[idx] = {
                "idx": idx,
                "tool_id": tool_id,
                "tool_name": tool_name,
                "tool_args": tool_args,
                "output": tool_output,
                "ok": False,
                "duration_ms": tool_ms,
            }
    finally:
        executor.shutdown(wait=False, cancel_futures=True)

    return [results_by_idx[i] for i in range(len(prepared))]


def describe_route_plan(request: TripRequest) -> tuple[str, list[tuple[str, str]]]:
    """Build a human-readable route description and expected ordered inter-city legs."""
    stops = [stop.city for stop in request.destinations]
    legs: list[tuple[str, str]] = []

    if request.origin:
        chain = [request.origin, *stops]
        if request.return_to_origin:
            chain.append(request.origin)
        for i in range(len(chain) - 1):
            if chain[i].strip().lower() != chain[i + 1].strip().lower():
                legs.append((chain[i], chain[i + 1]))
        route_str = " → ".join(chain)
    else:
        for i in range(len(stops) - 1):
            if stops[i].strip().lower() != stops[i + 1].strip().lower():
                legs.append((stops[i], stops[i + 1]))
        route_str = " → ".join(stops)

    return route_str, legs


def compute_draft_group_cost(draft: AgentPlannerDraft, travelers: int) -> dict[str, float]:
    """Deterministically compute exact group costs across all spots, meals, hotels, and legs."""
    safe_travelers = max(travelers, 1)
    rooms = max(math.ceil(safe_travelers / 2), 1)

    tickets = round(
        sum((spot.ticket_cost_per_person or 0.0) * safe_travelers for d in draft.days for spot in d.spots),
        2,
    )
    meals = round(
        sum((meal.cost_per_person or 0.0) * safe_travelers for d in draft.days for meal in d.meals),
        2,
    )
    hotels = round(sum((d.hotel_cost_per_night or 0.0) * rooms for d in draft.days), 2)
    local_transport = round(sum((d.transport_cost_per_person or 0.0) * safe_travelers for d in draft.days), 2)
    intercity_transport = round(sum((leg.cost_per_person or 0.0) * safe_travelers for leg in draft.intercity_legs), 2)
    total = round(tickets + meals + hotels + local_transport + intercity_transport, 2)

    return {
        "travelers": float(safe_travelers),
        "rooms": float(rooms),
        "tickets": tickets,
        "meals": meals,
        "hotels": hotels,
        "local_transport": local_transport,
        "intercity_transport": intercity_transport,
        "total_transport": round(local_transport + intercity_transport, 2),
        "total": total,
    }


def critique_planner_draft(
    llm,
    request: TripRequest,
    draft: AgentPlannerDraft,
    tool_observations: dict[str, list[str]],
    tracker: AgentRunTracker | None = None,
    structured_invoker: Callable[..., Any] = invoke_structured,
) -> ItineraryCritique | None:
    """Siloed Critic / Verifier step for worldwide single- and multi-city plans."""
    cost_summary = compute_draft_group_cost(draft, request.travelers)
    route_str, expected_legs = describe_route_plan(request)
    critic_system, critic_human = build_critic_prompts(
        request=request,
        route_str=route_str,
        expected_legs=expected_legs,
        cost_summary=cost_summary,
        tool_observations=tool_observations,
        draft_dump=draft.model_dump(mode="json"),
    )
    critic_messages: list[BaseMessage] = [
        SystemMessage(content=critic_system),
        HumanMessage(content=critic_human),
    ]
    return structured_invoker(
        llm,
        ItineraryCritique,
        critic_messages,
        step_name="critic_evaluate",
        tracker=tracker,
    )


def _record_tool_observation(
    tool_name: str,
    tool_args: dict[str, Any],
    tool_output: str,
    tool_observations: dict[str, list[str]],
    verified_places_by_city: dict[str, list[dict[str, Any]]],
    verified_routes_by_leg: dict[tuple[str, str], dict[str, Any]] | None = None,
) -> None:
    if tool_name == "fetch_weather_forecast":
        tool_observations["weather"].append(tool_output)
    elif tool_name in ("search_local_guide", "fetch_wikivoyage_guide"):
        tool_observations["guides"].append(tool_output)
    elif tool_name == "search_places":
        tool_observations["places"].append(tool_output)
        try:
            parsed_places = json.loads(tool_output)
            city_key = str(
                parsed_places.get("city") or tool_args.get("city") or ""
            ).strip().lower()
            items = parsed_places.get("places")
            if city_key and isinstance(items, list):
                verified_places_by_city.setdefault(city_key, []).extend(
                    [p for p in items if isinstance(p, dict)]
                )
        except Exception:
            pass
    elif tool_name == "plan_intercity_route":
        tool_observations["routes"].append(tool_output)
        if verified_routes_by_leg is not None:
            record_verified_route(verified_routes_by_leg, tool_args, tool_output)


def run_travel_planner_agent(
    request: TripRequest,
    day_count: int,
    on_event: EventCallback | None = None,
    tracker: AgentRunTracker | None = None,
    user_memories: list[str] | None = None,
    *,
    llm_builder: Callable[[], Any] = build_chat_llm,
    structured_invoker: Callable[..., Any] = invoke_structured,
    tool_executor: Callable[[str, dict], tuple[str, bool]] = execute_tool_call,
    critic_evaluator: Callable[..., ItineraryCritique | None] | None = None,
) -> tuple[AgentPlannerDraft | None, list[str]]:
    """
    Run the worldwide, door-to-door, tool-calling travel planning agent with
    concurrent batched tool execution and a siloed Critic / Verifier revision loop.
    """
    target_lang = resolve_language(request.language)
    target_lang_name = get_language_name(target_lang)
    agent_notes: list[str] = []
    route_str, expected_legs = describe_route_plan(request)

    emit_event(
        on_event,
        "progress",
        {
            "stage": "agent_start",
            "message": f"Starting AI travel planner for {route_str} ({day_count} days)...",
        },
        tracker=tracker,
    )

    llm = llm_builder()
    if llm is None:
        agent_notes.append(
            "[Agent] Neither Vertex AI nor LLM_API_KEY is configured; fell back to deterministic planner."
        )
        emit_event(
            on_event,
            "progress",
            {
                "stage": "fallback",
                "message": "LLM unavailable; using deterministic fallback planner.",
            },
            tracker=tracker,
        )
        return None, agent_notes

    system_prompt = build_planner_system_prompt(target_lang_name, target_lang)
    human_prompt = build_planner_human_prompt(
        request=request,
        day_count=day_count,
        route_str=route_str,
        expected_legs=expected_legs,
        user_memories=user_memories,
    )

    messages: list[BaseMessage] = [
        SystemMessage(content=system_prompt),
        HumanMessage(content=human_prompt),
    ]
    tool_observations: dict[str, list[str]] = {
        "weather": [],
        "guides": [],
        "places": [],
        "routes": [],
    }
    verified_places_by_city: dict[str, list[dict[str, Any]]] = {}
    verified_routes_by_leg: dict[tuple[str, str], dict[str, Any]] = {}

    backend_mode = (
        f"vertexai(project={GOOGLE_CLOUD_PROJECT}, location={GOOGLE_CLOUD_LOCATION or 'global'})"
        if LLM_USE_VERTEXAI and GOOGLE_CLOUD_PROJECT
        else f"api_key(base_url={LLM_BASE_URL or '<DEFAULT>'})"
    )
    print(f"[travel_agent] Starting worldwide multi-city agent (route={route_str}, model={LLM_MODEL}, mode={backend_mode})")

    try:
        llm_with_tools = llm.bind_tools(AGENT_TOOLS)
        for step in range(MAX_TOOL_ITERATIONS):
            t_llm = time.monotonic()
            ai_message: AIMessage = llm_with_tools.invoke(messages)
            llm_ms = int(round((time.monotonic() - t_llm) * 1000))
            if tracker is not None:
                tracker.record_llm_call(f"tool_reasoning_step_{step + 1}", llm_ms, ai_message)
            messages.append(ai_message)

            tool_calls = getattr(ai_message, "tool_calls", None) or []
            if not tool_calls:
                print(f"[travel_agent] Agent finished tool reasoning at step {step + 1}.")
                break

            batch_results = execute_tool_batch(
                tool_calls,
                step_index=step,
                tool_executor=tool_executor,
                on_event=on_event,
                tracker=tracker,
            )
            for item in batch_results:
                tool_name = item["tool_name"]
                tool_args = item["tool_args"]
                tool_output = item["output"]
                tool_id = item["tool_id"]
                print(f"[travel_agent] Tool call -> {tool_name}({tool_args})")
                agent_notes.append(f"[Agent Tool] {tool_name}({json.dumps(tool_args, ensure_ascii=False)})")
                _record_tool_observation(
                    tool_name,
                    tool_args,
                    tool_output,
                    tool_observations,
                    verified_places_by_city,
                    verified_routes_by_leg,
                )
                messages.append(ToolMessage(content=tool_output, tool_call_id=tool_id))
    except Exception as exc:
        logger.warning("Travel agent tool-calling loop failed: %s: %s", type(exc).__name__, exc)
        agent_notes.append(f"[Agent] Tool-calling failed ({type(exc).__name__}); fell back to deterministic planner.")
        return None, agent_notes

    emit_event(
        on_event,
        "progress",
        {
            "stage": "drafting",
            "message": f"Drafting structured {day_count}-day itinerary for {route_str}...",
        },
        tracker=tracker,
    )
    finalization_instruction = HumanMessage(
        content=build_finalization_prompt(
            day_count=day_count,
            expected_legs=expected_legs,
            target_lang_name=target_lang_name,
            target_lang=target_lang,
        )
    )
    final_messages = [*messages, finalization_instruction]

    draft: AgentPlannerDraft | None = structured_invoker(
        llm,
        AgentPlannerDraft,
        final_messages,
        step_name="draft_itinerary",
        tracker=tracker,
    )
    if draft is None or len(draft.days) != day_count:
        actual_days = len(draft.days) if draft is not None else 0
        print(f"[travel_agent] Day count mismatch: expected={day_count}, actual={actual_days}")
        agent_notes.append("[Agent] Output day count mismatch; fell back to deterministic planner.")
        return None, agent_notes

    draft = repair_empty_days_if_needed(
        llm,
        draft,
        final_messages,
        day_count,
        target_lang_name,
        target_lang,
        tracker=tracker,
        structured_invoker=structured_invoker,
    )
    draft = hydrate_intercity_legs(draft, verified_routes_by_leg, request=request)

    evaluate_critic = critic_evaluator or (
        lambda _llm, _req, _draft, _obs, tracker=None: critique_planner_draft(
            _llm,
            _req,
            _draft,
            _obs,
            tracker=tracker,
            structured_invoker=structured_invoker,
        )
    )

    for revision_round in range(MAX_REVISION_ROUNDS):
        emit_event(
            on_event,
            "progress",
            {
                "stage": "critic_start",
                "message": "Quality Critic reviewing route feasibility, weather fit, budget, and preferences...",
            },
            tracker=tracker,
        )
        critique = evaluate_critic(
            llm,
            request,
            draft,
            tool_observations,
            tracker=tracker,
        )
        if critique is None:
            print("[travel_agent] Critic step returned None; keeping initial draft.")
            break

        scores = {
            "weather": critique.weather_score,
            "budget": critique.budget_score,
            "notes": critique.notes_score,
            "grounding": critique.grounding_score,
        }
        scores_text = (
            f"weather={critique.weather_score}/5, "
            f"budget={critique.budget_score}/5, "
            f"notes={critique.notes_score}/5, "
            f"grounding={critique.grounding_score}/5"
        )
        needs_revision = not critique.passed or min(scores.values()) < 4

        if tracker is not None:
            tracker.critic_passed = not needs_revision

        if not needs_revision:
            print(f"[travel_agent] Critic PASSED ({scores_text}).")
            agent_notes.append(f"[Agent Critic] PASSED ({scores_text}).")
            emit_event(
                on_event,
                "progress",
                {
                    "stage": "critic_result",
                    "passed": True,
                    "scores": scores,
                    "message": f"Quality Critic passed ({scores_text}).",
                },
                tracker=tracker,
            )
            break

        if tracker is not None:
            tracker.revision_triggered = True

        issues_summary = "; ".join(critique.issues) if critique.issues else critique.revision_feedback
        print(f"[travel_agent] Critic flagged issues ({scores_text}) -> revising: {issues_summary}")
        agent_notes.append(f"[Agent Critic] Revision triggered ({scores_text}): {issues_summary}")
        emit_event(
            on_event,
            "progress",
            {
                "stage": "revision",
                "passed": False,
                "scores": scores,
                "issues": critique.issues,
                "message": f"Refining itinerary based on Critic feedback ({scores_text})...",
            },
            tracker=tracker,
        )

        revision_prompt = HumanMessage(
            content=build_revision_prompt(
                day_count=day_count,
                draft_dump=draft.model_dump(mode="json"),
                issues=critique.issues,
                revision_feedback=critique.revision_feedback,
                target_lang_name=target_lang_name,
                target_lang=target_lang,
            )
        )
        revised_draft = structured_invoker(
            llm,
            AgentPlannerDraft,
            [*final_messages, revision_prompt],
            step_name=f"revise_itinerary_round_{revision_round + 1}",
            tracker=tracker,
        )
        if revised_draft is not None and len(revised_draft.days) == day_count:
            draft = repair_empty_days_if_needed(
                llm,
                revised_draft,
                final_messages,
                day_count,
                target_lang_name,
                target_lang,
                tracker=tracker,
                structured_invoker=structured_invoker,
            )
            print(f"[travel_agent] Revision round {revision_round + 1} applied successfully.")
            agent_notes.append(f"[Agent Revision] Applied critic feedback (round {revision_round + 1}).")
        else:
            print("[travel_agent] Revision output invalid; keeping initial draft.")
            agent_notes.append("[Agent Revision] Revision failed validation; kept initial draft.")
            break

    draft = hydrate_intercity_legs(draft, verified_routes_by_leg, request=request)
    draft._verified_places_by_city = verified_places_by_city
    agent_notes.insert(0, f"[Agent] Generated worldwide door-to-door itinerary ({route_str}) via 5-tool + critic agent.")
    return draft, agent_notes
