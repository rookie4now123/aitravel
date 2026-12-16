from __future__ import annotations

from typing import Any

from langchain_core.messages import BaseMessage
from pydantic import BaseModel

from app.agents.orchestrator import (
    AGENT_TOOLS,
    MAX_REVISION_ROUNDS,
    MAX_TOOL_ITERATIONS,
    TOOLS_BY_NAME,
    TOOL_PROGRESS_LABELS,
    EventCallback,
    build_chat_llm as _orchestrator_build_chat_llm,
    compute_draft_group_cost as _compute_draft_group_cost,
    critique_planner_draft as _orchestrator_critique_planner_draft,
    describe_route_plan as _describe_route_plan,
    emit_event as _emit,
    execute_tool_call as _orchestrator_execute_tool_call,
    run_travel_planner_agent as _orchestrator_run_travel_planner_agent,
)
from app.agents.parsers import (
    AgentDayDraft,
    AgentIntercityLegDraft,
    AgentMealDraft,
    AgentPlannerDraft,
    AgentSpotDraft,
    ItineraryCritique,
    extract_json_object as _extract_json_object,
    extract_raw_text as _extract_raw_text,
    invoke_structured as _orchestrator_invoke_structured,
    is_non_retryable_llm_error as _is_non_retryable_llm_error,
    repair_empty_days_if_needed as _orchestrator_repair_empty_days_if_needed,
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
from app.services.observability_service import AgentRunTracker


def _build_chat_llm():
    return _orchestrator_build_chat_llm(
        llm_model=LLM_MODEL,
        llm_use_vertexai=LLM_USE_VERTEXAI,
        google_cloud_project=GOOGLE_CLOUD_PROJECT,
        google_cloud_location=GOOGLE_CLOUD_LOCATION,
        llm_api_key=LLM_API_KEY,
        llm_base_url=LLM_BASE_URL,
        llm_timeout_seconds=LLM_TIMEOUT_SECONDS,
        llm_max_retries=LLM_MAX_RETRIES,
    )


def _invoke_structured(
    llm,
    schema_cls: type[BaseModel],
    messages: list[BaseMessage],
    step_name: str = "structured_call",
    tracker: AgentRunTracker | None = None,
):
    return _orchestrator_invoke_structured(
        llm,
        schema_cls,
        messages,
        step_name=step_name,
        tracker=tracker,
    )


def _execute_tool_call(tool_name: str, tool_args: dict) -> tuple[str, bool]:
    return _orchestrator_execute_tool_call(tool_name, tool_args)


def _critique_planner_draft(
    llm,
    request: TripRequest,
    draft: AgentPlannerDraft,
    tool_observations: dict[str, list[str]],
    tracker: AgentRunTracker | None = None,
) -> ItineraryCritique | None:
    return _orchestrator_critique_planner_draft(
        llm,
        request,
        draft,
        tool_observations,
        tracker=tracker,
        structured_invoker=_invoke_structured,
    )


def _repair_empty_days_if_needed(
    llm,
    draft: AgentPlannerDraft,
    final_messages: list[BaseMessage],
    day_count: int,
    target_lang_name: str,
    target_lang: str,
    tracker: AgentRunTracker | None = None,
) -> AgentPlannerDraft:
    return _orchestrator_repair_empty_days_if_needed(
        llm,
        draft,
        final_messages,
        day_count,
        target_lang_name,
        target_lang,
        tracker=tracker,
        structured_invoker=_invoke_structured,
    )


def run_travel_planner_agent(
    request: TripRequest,
    day_count: int,
    on_event: EventCallback | None = None,
    tracker: AgentRunTracker | None = None,
    user_memories: list[str] | None = None,
) -> tuple[AgentPlannerDraft | None, list[str]]:
    return _orchestrator_run_travel_planner_agent(
        request,
        day_count,
        on_event=on_event,
        tracker=tracker,
        user_memories=user_memories,
        llm_builder=_build_chat_llm,
        structured_invoker=_invoke_structured,
        tool_executor=_execute_tool_call,
        critic_evaluator=_critique_planner_draft,
    )


__all__ = [
    "AGENT_TOOLS",
    "AgentDayDraft",
    "AgentIntercityLegDraft",
    "AgentMealDraft",
    "AgentPlannerDraft",
    "AgentSpotDraft",
    "EventCallback",
    "ItineraryCritique",
    "MAX_REVISION_ROUNDS",
    "MAX_TOOL_ITERATIONS",
    "TOOLS_BY_NAME",
    "TOOL_PROGRESS_LABELS",
    "_build_chat_llm",
    "_compute_draft_group_cost",
    "_critique_planner_draft",
    "_describe_route_plan",
    "_emit",
    "_execute_tool_call",
    "_extract_json_object",
    "_extract_raw_text",
    "_invoke_structured",
    "_is_non_retryable_llm_error",
    "_repair_empty_days_if_needed",
    "run_travel_planner_agent",
]
