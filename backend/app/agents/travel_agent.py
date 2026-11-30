from __future__ import annotations

import json
import logging
import math
import time
from typing import Any, Callable

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage
from pydantic import BaseModel, Field

from app.agents.tools.local_guide_tool import search_local_guide
from app.agents.tools.places_tool import search_places
from app.agents.tools.weather_tool import fetch_weather_forecast
from app.agents.tools.wikivoyage_tool import fetch_wikivoyage_guide
from app.agents.trip_planner_agent import PlannerDraft
from app.core.config import (
    GOOGLE_CLOUD_LOCATION,
    GOOGLE_CLOUD_PROJECT,
    LLM_API_KEY,
    LLM_BASE_URL,
    LLM_MAX_RETRIES,
    LLM_MODEL,
    LLM_TIMEOUT_SECONDS,
    LLM_USE_VERTEXAI,
)
from app.schemas.trip import TripRequest
from app.services.observability_service import AgentRunTracker


logger = logging.getLogger(__name__)

EventCallback = Callable[[str, dict[str, Any]], None]

AGENT_TOOLS = [
    fetch_weather_forecast,
    search_local_guide,
    fetch_wikivoyage_guide,
    search_places,
]
TOOLS_BY_NAME = {t.name: t for t in AGENT_TOOLS}
MAX_TOOL_ITERATIONS = 8
MAX_REVISION_ROUNDS = 1

TOOL_PROGRESS_LABELS = {
    "fetch_weather_forecast": "Checking live weather forecast",
    "search_local_guide": "Searching curated local travel guides",
    "fetch_wikivoyage_guide": "Fetching live Wikivoyage travel guide",
    "search_places": "Verifying real venues and restaurants",
}


class ItineraryCritique(BaseModel):
    """Structured rubric evaluation from the siloed Critic / Verifier (Book Ch. 6 & 9)."""

    weather_score: int = Field(
        ...,
        ge=1,
        le=5,
        description="1-5: Alignment of daily attractions and transport modes with the real weather forecast.",
    )
    budget_score: int = Field(
        ...,
        ge=1,
        le=5,
        description="1-5: Realism of USD unit costs and alignment of computed group total with target budget.",
    )
    notes_score: int = Field(
        ...,
        ge=1,
        le=5,
        description="1-5: Adherence to user preferences, dietary preferences, pace, and special_notes inside daily plans.",
    )
    grounding_score: int = Field(
        ...,
        ge=1,
        le=5,
        description="1-5: Grounding of venues, restaurants, and neighborhoods in real retrieved guides/places.",
    )
    passed: bool = Field(
        ...,
        description="True only if all scores are >= 4 and there are no major weather, budget, or constraint violations.",
    )
    issues: list[str] = Field(
        default_factory=list,
        description="Concrete, day-specific issues found (empty list if passed).",
    )
    revision_feedback: str = Field(
        default="",
        description="Actionable instructions for revising the itinerary if passed is False.",
    )


def _emit(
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


def _extract_raw_text(response: object) -> str:
    raw_text = getattr(response, "content", "")
    if isinstance(raw_text, list):
        return "".join(
            item.get("text", "") if isinstance(item, dict) else str(item)
            for item in raw_text
        )
    return str(raw_text)


def _extract_json_object(raw_text: str) -> str | None:
    """Fallback JSON extraction from raw model text."""
    text = raw_text.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        text = "\n".join(lines).strip()
        if text.lower().startswith("json"):
            text = text[4:].strip()

    start_index = text.find("{")
    end_index = text.rfind("}")
    if start_index == -1 or end_index == -1 or end_index <= start_index:
        return None
    return text[start_index : end_index + 1]


def _build_chat_llm():
    """Create ChatGoogleGenerativeAI instance using Vertex AI or API key."""
    try:
        from langchain_google_genai import ChatGoogleGenerativeAI
    except ImportError:
        logger.warning("langchain-google-genai is not installed.")
        return None

    if LLM_USE_VERTEXAI and GOOGLE_CLOUD_PROJECT:
        try:
            return ChatGoogleGenerativeAI(
                model=LLM_MODEL,
                temperature=0.3,
                vertexai=True,
                project=GOOGLE_CLOUD_PROJECT,
                location=GOOGLE_CLOUD_LOCATION or "global",
                timeout=LLM_TIMEOUT_SECONDS,
                max_retries=LLM_MAX_RETRIES,
            )
        except Exception as exc:
            logger.warning("Vertex AI initialization failed: %s", exc)

    if LLM_API_KEY:
        try:
            return ChatGoogleGenerativeAI(
                model=LLM_MODEL,
                temperature=0.3,
                api_key=LLM_API_KEY,
                base_url=LLM_BASE_URL or None,
                timeout=LLM_TIMEOUT_SECONDS,
                max_retries=LLM_MAX_RETRIES,
            )
        except Exception as exc:
            logger.warning("Gemini API key initialization failed: %s", exc)

    return None


def _invoke_structured(
    llm,
    schema_cls: type[BaseModel],
    messages: list[BaseMessage],
    step_name: str = "structured_call",
    tracker: AgentRunTracker | None = None,
):
    """Invoke LLM with structured output, capturing token usage & latency via include_raw=True."""
    t0 = time.monotonic()
    try:
        structured_llm = llm.with_structured_output(schema_cls, include_raw=True)
        bundle = structured_llm.invoke(messages)
        duration_ms = int(round((time.monotonic() - t0) * 1000))

        if isinstance(bundle, dict) and "parsed" in bundle:
            if tracker is not None:
                tracker.record_llm_call(step_name, duration_ms, bundle.get("raw"))
            parsed = bundle.get("parsed")
            if parsed is not None:
                return (
                    parsed
                    if isinstance(parsed, schema_cls)
                    else schema_cls.model_validate(parsed)
                )
            # If include_raw returned raw text but parsing failed, try manual JSON extraction
            raw_msg = bundle.get("raw")
            if raw_msg is not None:
                json_text = _extract_json_object(_extract_raw_text(raw_msg))
                if json_text is not None:
                    return schema_cls.model_validate(json.loads(json_text))
        else:
            if tracker is not None:
                tracker.record_llm_call(step_name, duration_ms, None)
            return (
                bundle
                if isinstance(bundle, schema_cls)
                else schema_cls.model_validate(bundle)
            )
    except Exception as exc:
        print(
            f"[travel_agent] Structured {schema_cls.__name__} failed, trying JSON fallback: "
            f"{type(exc).__name__}: {exc}"
        )

    t1 = time.monotonic()
    try:
        response = llm.invoke(messages)
        duration_ms = int(round((time.monotonic() - t1) * 1000))
        if tracker is not None:
            tracker.record_llm_call(f"{step_name}_fallback", duration_ms, response)
        json_text = _extract_json_object(_extract_raw_text(response))
        if json_text is not None:
            return schema_cls.model_validate(json.loads(json_text))
    except Exception as fallback_exc:
        print(
            f"[travel_agent] {schema_cls.__name__} JSON fallback failed: "
            f"{type(fallback_exc).__name__}: {fallback_exc}"
        )
    return None


def _execute_tool_call(tool_name: str, tool_args: dict) -> tuple[str, bool]:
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


def _compute_draft_group_cost(draft: PlannerDraft, travelers: int) -> dict[str, float]:
    """Deterministically compute exact group costs from PlannerDraft unit prices for the Critic."""
    safe_travelers = max(travelers, 1)
    rooms = max(math.ceil(safe_travelers / 2), 1)

    tickets = round(sum((d.ticket_cost_per_person or 0.0) * safe_travelers for d in draft.days), 2)
    meals = round(sum((d.meal_cost_per_person or 0.0) * safe_travelers for d in draft.days), 2)
    hotels = round(sum((d.hotel_cost_per_night or 0.0) * rooms for d in draft.days), 2)
    transport = round(sum((d.transport_cost_per_person or 0.0) * safe_travelers for d in draft.days), 2)
    total = round(tickets + meals + hotels + transport, 2)

    return {
        "travelers": float(safe_travelers),
        "rooms": float(rooms),
        "tickets": tickets,
        "meals": meals,
        "hotels": hotels,
        "transport": transport,
        "total": total,
    }


def _critique_planner_draft(
    llm,
    request: TripRequest,
    draft: PlannerDraft,
    tool_observations: dict[str, list[str]],
    tracker: AgentRunTracker | None = None,
) -> ItineraryCritique | None:
    """Siloed Critic / Verifier step (Book Ch. 6 & 9)."""
    cost_summary = _compute_draft_group_cost(draft, request.travelers)
    weather_context = "\n".join(tool_observations.get("weather", [])) or "No weather tool data captured."
    places_context = "\n".join(tool_observations.get("places", [])[:3]) or "No place verification data captured."

    critic_system = (
        "You are a strict, impartial Travel Itinerary Verifier and Quality Critic.\n"
        "Evaluate the proposed travel draft against the user's constraints, real weather forecast, "
        "exact computed group budget, and retrieved place data using a 1-5 rubric:\n"
        "  1 = Poor / major violation, 2 = Bad, 3 = Mediocre / partial miss, 4 = Good, 5 = Excellent.\n"
        "Set `passed = True` ONLY if all 4 scores are >= 4 and there are no major violations:\n"
        "- Weather violation: scheduling an outdoor-only park/walk/bike tour on a heavy rain, storm, or snow day.\n"
        "- Budget violation: computed group total exceeds target budget by more than 15% when budget > 0 "
        "(unless target budget is genuinely impossible for the city/days/travelers, in which case note it clearly).\n"
        "- Notes/constraint violation: ignoring explicit special_notes (e.g., sunset, sleep in, photography), "
        "dietary_preferences, or requested pace.\n"
        "- Grounding violation: vague placeholder names like 'Local Restaurant 1' or fake venues."
    )

    critic_human = f"""
USER REQUEST:
- Destination: {request.destination}
- Dates: {request.start_date.isoformat()} to {request.end_date.isoformat()}
- Travelers: {request.travelers}
- Target Budget (USD): {request.budget}
- Preferences: {', '.join(request.preferences) if request.preferences else 'None'}
- Pace: {request.pace or 'Moderate'}
- Dietary Preferences: {', '.join(request.dietary_preferences) if request.dietary_preferences else 'None'}
- Hotel Level: {request.hotel_level or 'Comfortable'}
- Special Notes: {request.special_notes or 'None'}

EXACT PYTHON-COMPUTED GROUP COST OF DRAFT (USD):
{json.dumps(cost_summary, indent=2)}

WEATHER FORECAST RETRIEVED BY TOOLS:
{weather_context[:2500]}

VERIFIED PLACES RETRIEVED BY TOOLS:
{places_context[:2500]}

PROPOSED ITINERARY DRAFT:
{json.dumps(draft.model_dump(mode="json"), ensure_ascii=False, indent=2)}

Evaluate strictly against all 4 rubric criteria and provide concrete day-by-day revision_feedback if `passed` is False.
"""

    critic_messages: list[BaseMessage] = [
        SystemMessage(content=critic_system),
        HumanMessage(content=critic_human),
    ]
    return _invoke_structured(
        llm,
        ItineraryCritique,
        critic_messages,
        step_name="critic_evaluate",
        tracker=tracker,
    )


def run_travel_planner_agent(
    request: TripRequest,
    day_count: int,
    on_event: EventCallback | None = None,
    tracker: AgentRunTracker | None = None,
    user_memories: list[str] | None = None,
) -> tuple[PlannerDraft | None, list[str]]:
    """
    Run the real tool-calling travel planning agent with live SSE event emission
    and per-step token/latency observability.
    """
    agent_notes: list[str] = []
    _emit(
        on_event,
        "progress",
        {
            "stage": "agent_start",
            "message": f"Starting AI travel planner for {request.destination} ({day_count} days)...",
        },
        tracker=tracker,
    )

    llm = _build_chat_llm()
    if llm is None:
        agent_notes.append(
            "[Agent] Neither Vertex AI nor LLM_API_KEY is configured; fell back to deterministic planner."
        )
        _emit(
            on_event,
            "progress",
            {
                "stage": "fallback",
                "message": "LLM unavailable; using deterministic fallback planner.",
            },
            tracker=tracker,
        )
        return None, agent_notes

    system_prompt = (
        "You are an autonomous, tool-using European travel planning agent.\n"
        "You have 4 tools: `fetch_weather_forecast`, `search_local_guide`, `fetch_wikivoyage_guide`, and `search_places`.\n\n"
        "AGENT PROCESS:\n"
        "1. ALWAYS call `fetch_weather_forecast(city)` to inspect real weather for the destination.\n"
        "2. ALWAYS call `search_local_guide(city, topic)` first to check for curated local guides.\n"
        "3. If `search_local_guide` returns `found: false`—OR if you need richer restaurant, hotel, "
        "neighborhood, or indoor attraction ideas—call `fetch_wikivoyage_guide(city, focus)` to pull "
        "a live travel guide.\n"
        "4. Use `search_places(query, city)` (1 to 3 targeted calls) to verify real top attractions, "
        "restaurants, or hotels so you avoid invented names and keep daily logistics geographically sensible.\n"
        "5. Match each day's main attraction and transport_mode to the real weather on that date:\n"
        "   - Rainy, snowy, stormy, or freezing days: prioritize indoor museums, galleries, historic halls, "
        "covered markets, or cozy cafés, with sheltered transit (tram, metro, bus, or taxi).\n"
        "   - Clear, mild, or sunny days: prioritize outdoor walks, old town squares, viewpoints, parks, or sunset spots.\n"
        "   - If trip dates fall outside the 7-day forecast window, adapt using seasonal climate for those dates.\n"
        "6. Provide realistic USD unit prices for the destination city (0 for free squares/parks/viewpoints), "
        "real hotel recommendations matching hotel_level, and integrate Additional Notes directly into daily plans."
    )
    memory_block = (
    "\n".join(f"- {m}" for m in user_memories)
    if user_memories
    else "None"
)

    human_prompt = f"""
Plan a {day_count}-day trip with the following requirements:
- Destination: {request.destination}
- Start Date: {request.start_date.isoformat()}
- End Date: {request.end_date.isoformat()}
- Travelers: {request.travelers}
- Total Target Budget (USD): {request.budget}
- Preferences: {', '.join(request.preferences) if request.preferences else 'No special preferences'}
- Pace: {request.pace or 'Moderate'}
- Dietary Preferences: {', '.join(request.dietary_preferences) if request.dietary_preferences else 'None'}
- Hotel Level: {request.hotel_level or 'Comfortable'}
- Additional Notes: {request.special_notes or 'None'}
Remembered User Preferences (Long-Term Memory — respect dietary & style habits unless explicitly overridden above):
{memory_block}
Use your tools to gather real weather, city guide information, and verified venues first, then outline your weather-adapted, grounded itinerary.
"""

    messages: list[BaseMessage] = [
        SystemMessage(content=system_prompt),
        HumanMessage(content=human_prompt),
    ]
    tool_observations: dict[str, list[str]] = {
        "weather": [],
        "guides": [],
        "places": [],
    }

    backend_mode = (
        f"vertexai(project={GOOGLE_CLOUD_PROJECT}, location={GOOGLE_CLOUD_LOCATION or 'global'})"
        if LLM_USE_VERTEXAI and GOOGLE_CLOUD_PROJECT
        else f"api_key(base_url={LLM_BASE_URL or '<DEFAULT>'})"
    )
    print(f"[travel_agent] Starting tool-calling agent (model={LLM_MODEL}, mode={backend_mode})")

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

            for idx, call in enumerate(tool_calls):
                tool_name = str(call.get("name", ""))
                tool_args = call.get("args") if isinstance(call.get("args"), dict) else {}
                tool_id = str(call.get("id") or f"call_{step}_{idx}_{tool_name}")

                friendly_label = TOOL_PROGRESS_LABELS.get(tool_name, f"Running {tool_name}")
                _emit(
                    on_event,
                    "progress",
                    {
                        "stage": "tool_start",
                        "tool": tool_name,
                        "args": tool_args,
                        "message": f"{friendly_label}...",
                    },
                    tracker=tracker,
                )

                print(f"[travel_agent] Tool call -> {tool_name}({tool_args})")
                agent_notes.append(f"[Agent Tool] {tool_name}({json.dumps(tool_args, ensure_ascii=False)})")

                t_tool = time.monotonic()
                tool_output, ok = _execute_tool_call(tool_name, tool_args)
                tool_ms = int(round((time.monotonic() - t_tool) * 1000))
                if tracker is not None:
                    tracker.record_tool_call(tool_name, tool_args, tool_ms, ok=ok)

                _emit(
                    on_event,
                    "progress",
                    {
                        "stage": "tool_end",
                        "tool": tool_name,
                        "duration_ms": tool_ms,
                        "ok": ok,
                        "message": f"{friendly_label} completed ({tool_ms} ms).",
                    },
                    tracker=tracker,
                )

                if tool_name == "fetch_weather_forecast":
                    tool_observations["weather"].append(tool_output)
                elif tool_name in ("search_local_guide", "fetch_wikivoyage_guide"):
                    tool_observations["guides"].append(tool_output)
                elif tool_name == "search_places":
                    tool_observations["places"].append(tool_output)

                messages.append(ToolMessage(content=tool_output, tool_call_id=tool_id))
    except Exception as exc:
        logger.warning("Travel agent tool-calling loop failed: %s: %s", type(exc).__name__, exc)
        agent_notes.append(f"[Agent] Tool-calling failed ({type(exc).__name__}); fell back to deterministic planner.")
        return None, agent_notes

    # Step 2: Generate structured PlannerDraft
    _emit(
        on_event,
        "progress",
        {
            "stage": "drafting",
            "message": f"Drafting structured {day_count}-day itinerary for {request.destination}...",
        },
        tracker=tracker,
    )
    finalization_instruction = HumanMessage(
        content=(
            f"Now finalize the complete {day_count}-day itinerary as structured output.\n"
            f"Rules:\n"
            f"1. day_index must be sequentially numbered from 1 to {day_count}.\n"
            f"2. Reflect the weather forecast findings in daily attractions, transport_mode, and daily_note "
            f"(explicitly aligning indoor/outdoor choices with expected weather).\n"
            f"3. Ground attractions, restaurants, dishes, and hotels in the local guide, Wikivoyage, "
            f"and `search_places` results retrieved.\n"
            f"4. Provide realistic USD unit prices (ticket_cost_per_person, meal_cost_per_person, "
            f"hotel_cost_per_night, transport_cost_per_person) keeping {request.travelers} traveler(s) "
            f"aligned with the ${request.budget:.0f} budget when feasible.\n"
            f"5. Reflect Additional Notes ({request.special_notes or 'None'}) directly inside the daily plans."
        )
    )
    final_messages = [*messages, finalization_instruction]

    draft: PlannerDraft | None = _invoke_structured(
        llm,
        PlannerDraft,
        final_messages,
        step_name="draft_itinerary",
        tracker=tracker,
    )
    if draft is None or len(draft.days) != day_count:
        actual_days = len(draft.days) if draft is not None else 0
        print(f"[travel_agent] Day count mismatch: expected={day_count}, actual={actual_days}")
        agent_notes.append("[Agent] Output day count mismatch; fell back to deterministic planner.")
        return None, agent_notes

    # Step 3: Siloed Critic / Verifier & Targeted Feedback Revision (Book Ch. 6 & 9)
    for revision_round in range(MAX_REVISION_ROUNDS):
        _emit(
            on_event,
            "progress",
            {
                "stage": "critic_start",
                "message": "Quality Critic reviewing weather fit, budget, preferences, and grounding...",
            },
            tracker=tracker,
        )
        critique = _critique_planner_draft(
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
            _emit(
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
        _emit(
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
            content=(
                f"A quality verifier reviewed your {day_count}-day draft and found issues to fix.\n\n"
                f"Previous Draft:\n{json.dumps(draft.model_dump(mode='json'), ensure_ascii=False, indent=2)}\n\n"
                f"Verifier Issues:\n"
                + "\n".join(f"- {issue}" for issue in critique.issues)
                + f"\n\nRevision Instructions:\n{critique.revision_feedback}\n\n"
                f"Output the revised, improved {day_count}-day PlannerDraft addressing every issue above "
                f"while preserving day_index 1..{day_count} and realistic USD unit pricing."
            )
        )
        revised_draft = _invoke_structured(
            llm,
            PlannerDraft,
            [*final_messages, revision_prompt],
            step_name=f"revise_itinerary_round_{revision_round + 1}",
            tracker=tracker,
        )
        if revised_draft is not None and len(revised_draft.days) == day_count:
            draft = revised_draft
            print(f"[travel_agent] Revision round {revision_round + 1} applied successfully.")
            agent_notes.append(f"[Agent Revision] Applied critic feedback (round {revision_round + 1}).")
        else:
            print("[travel_agent] Revision output invalid; keeping initial draft.")
            agent_notes.append("[Agent Revision] Revision failed validation; kept initial draft.")
            break

    agent_notes.insert(0, "[Agent] Generated by tool-calling AI agent (weather + guide + places + critic).")
    return draft, agent_notes