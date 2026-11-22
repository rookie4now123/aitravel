from __future__ import annotations

import json
import logging

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage

from app.agents.tools.weather_tool import fetch_weather_forecast
from app.agents.trip_planner_agent import (
    PlannerDraft,
    _extract_json_object,
)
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


logger = logging.getLogger(__name__)


def _extract_raw_text(response: object) -> str:
    raw_text = getattr(response, "content", "")
    if isinstance(raw_text, list):
        return "".join(
            item.get("text", "") if isinstance(item, dict) else str(item)
            for item in raw_text
        )
    return str(raw_text)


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

AGENT_TOOLS = [fetch_weather_forecast]
TOOLS_BY_NAME = {tool.name: tool for tool in AGENT_TOOLS}
MAX_TOOL_ITERATIONS = 4


def _execute_tool_call(tool_name: str, tool_args: dict) -> str:
    """Safely execute a registered agent tool and return a string result."""
    selected_tool = TOOLS_BY_NAME.get(tool_name)
    if selected_tool is None:
        return json.dumps({"error": f"Unknown tool: {tool_name}"})

    try:
        result = selected_tool.invoke(tool_args)
        return result if isinstance(result, str) else json.dumps(result, ensure_ascii=False)
    except Exception as exc:
        return json.dumps({"error": f"Tool '{tool_name}' failed: {exc}"})


def run_travel_planner_agent(
    request: TripRequest,
    rag_contexts: list[str],
    day_count: int,
) -> tuple[PlannerDraft | None, list[str]]:
    """
    Run the real tool-calling travel planning agent.

    Returns:
        (PlannerDraft | None, agent_trace_notes)
    """
    agent_notes: list[str] = []
    llm = _build_chat_llm()
    if llm is None:
        agent_notes.append("[Agent] LLM_API_KEY not configured; fell back to deterministic planner.")
        return None, agent_notes

    guide_context = "\n\n".join(rag_contexts) if rag_contexts else "No local context"

    system_prompt = (
        "You are an autonomous, weather-aware European travel planning agent.\n"
        "You have access to external tools to gather real-time information before planning.\n\n"
        "AGENT PROCESS:\n"
        "1. ALWAYS call `fetch_weather_forecast` for the destination city first to inspect real weather conditions.\n"
        "2. Match each day's main attraction and transport_mode to the weather on that date:\n"
        "   - On rainy, snowy, stormy, or freezing days: prioritize indoor museums, galleries, historic halls, "
        "covered markets, or cozy cafés, and recommend sheltered transit (tram, metro, bus, or taxi) if needed.\n"
        "   - On clear, mild, or sunny days: prioritize outdoor walks, old town squares, viewpoints, parks, or sunset spots.\n"
        "   - If trip dates fall outside the 7-day forecast window, adapt using seasonal climate for those dates.\n"
        "3. Provide realistic USD unit prices for the destination city (0 for free squares/parks/viewpoints), "
        "real hotel recommendations matching hotel_level, and integrate any Additional Notes directly into the daily plan."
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

Local Guide Context:
{guide_context}

First gather any real-time information you need using your tools, then briefly outline your weather-adapted plan.
"""

    messages: list[BaseMessage] = [
        SystemMessage(content=system_prompt),
        HumanMessage(content=human_prompt),
    ]

    print(f"[travel_agent] Starting tool-calling agent (model={LLM_MODEL}, base_url={LLM_BASE_URL or '<DEFAULT>'})")

    try:
        llm_with_tools = llm.bind_tools(AGENT_TOOLS)
        for step in range(MAX_TOOL_ITERATIONS):
            ai_message: AIMessage = llm_with_tools.invoke(messages)
            messages.append(ai_message)

            tool_calls = getattr(ai_message, "tool_calls", None) or []
            if not tool_calls:
                print(f"[travel_agent] Agent finished tool reasoning at step {step + 1}.")
                break

            for idx, call in enumerate(tool_calls):
                tool_name = str(call.get("name", ""))
                tool_args = call.get("args") if isinstance(call.get("args"), dict) else {}
                tool_id = str(call.get("id") or f"call_{step}_{idx}_{tool_name}")

                print(f"[travel_agent] Tool call -> {tool_name}({tool_args})")
                agent_notes.append(f"[Agent Tool] {tool_name}({json.dumps(tool_args, ensure_ascii=False)})")

                tool_output = _execute_tool_call(tool_name, tool_args)
                messages.append(ToolMessage(content=tool_output, tool_call_id=tool_id))
    except Exception as exc:
        logger.warning("Travel agent tool-calling loop failed: %s: %s", type(exc).__name__, exc)
        agent_notes.append(f"[Agent] Tool-calling failed ({type(exc).__name__}); fell back to deterministic planner.")
        return None, agent_notes

    # Final step: convert the agent's weather-informed reasoning into strict PlannerDraft structure.
    finalization_instruction = HumanMessage(
        content=(
            f"Now finalize the complete {day_count}-day itinerary as structured output.\n"
            f"Rules:\n"
            f"1. day_index must be sequentially numbered from 1 to {day_count}.\n"
            f"2. Reflect the weather forecast findings in daily attractions, transport_mode, and daily_note "
            f"(mention why indoor/outdoor choices fit the expected weather).\n"
            f"3. Provide realistic USD unit prices (ticket_cost_per_person, meal_cost_per_person, "
            f"hotel_cost_per_night, transport_cost_per_person), real hotel_name, and dining suggestions "
            f"prioritizing Local Guide Context where available."
        )
    )
    final_messages = [*messages, finalization_instruction]

    draft: PlannerDraft | None = None
    try:
        structured_llm = llm.with_structured_output(PlannerDraft)
        raw_result = structured_llm.invoke(final_messages)
        draft = (
            raw_result
            if isinstance(raw_result, PlannerDraft)
            else PlannerDraft.model_validate(raw_result)
        )
    except Exception as exc:
        print(
            "[travel_agent] Structured finalization failed, trying raw JSON fallback: "
            f"{type(exc).__name__}: {exc}"
        )
        try:
            response = llm.invoke(final_messages)
            json_text = _extract_json_object(_extract_raw_text(response))
            if json_text is not None:
                draft = PlannerDraft.model_validate(json.loads(json_text))
        except Exception as fallback_exc:
            print(f"[travel_agent] Agent JSON fallback failed: {type(fallback_exc).__name__}: {fallback_exc}")
            agent_notes.append("[Agent] Failed to parse structured itinerary; fell back to deterministic planner.")
            return None, agent_notes

    if draft is None or len(draft.days) != day_count:
        actual_days = len(draft.days) if draft is not None else 0
        print(f"[travel_agent] Day count mismatch: expected={day_count}, actual={actual_days}")
        agent_notes.append("[Agent] Output day count mismatch; fell back to deterministic planner.")
        return None, agent_notes

    agent_notes.insert(0, "[Agent] Generated by tool-calling AI agent (weather-aware).")
    return draft, agent_notes