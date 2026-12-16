from __future__ import annotations

import json
import logging
import time
from typing import Any, Callable

from langchain_core.messages import BaseMessage, HumanMessage
from pydantic import BaseModel, Field, PrivateAttr

from app.agents.prompts.travel_prompts import build_empty_days_repair_prompt
from app.services.observability_service import AgentRunTracker

logger = logging.getLogger(__name__)


class AgentIntercityLegDraft(BaseModel):
    """Structured inter-city leg produced by the AI travel agent."""

    from_city: str = Field(..., description="Departure city")
    to_city: str = Field(..., description="Arrival city")
    mode: str = Field(default="flight", description="'flight', 'train', 'car', or 'vessel'")
    departure_day: int = Field(..., ge=1, description="Day index (1..day_count) when this leg occurs")
    estimated_distance_km: float | None = Field(default=None, ge=0)
    estimated_duration_hours: float | None = Field(default=None, ge=0)
    cost_per_person: float = Field(
        default=0.0,
        ge=0,
        description="Realistic one-way fare/cost in USD per person (for rental car, divide total vehicle cost per person)",
    )
    notes: str = Field(
        default="",
        description="Practical leg details (e.g., airport hubs WAW->MIA, direct/connecting flight, train station, scenic drive note)",
    )


class AgentSpotDraft(BaseModel):
    """Single chronological activity/spot in a morning-to-night daily plan."""

    name: str = Field(..., description="Verified name of the attraction, neighborhood walk, museum, or viewpoint")
    start_time: str = Field(
        ...,
        description="Realistic 24-hour start time HH:MM (e.g., '09:30', '14:00', '16:15', '19:30')",
    )
    end_time: str = Field(
        ...,
        description="Realistic 24-hour end time HH:MM chronologically after start_time",
    )
    description: str = Field(
        ...,
        description="Concrete plan of what the traveler will do and see during this time block",
    )
    ticket_cost_per_person: float | None = Field(
        default=None,
        ge=0,
        description="Realistic entry ticket cost in USD per person (0 for free bridges, squares, parks, neighborhoods)",
    )


class AgentMealDraft(BaseModel):
    """Single dining/cafe recommendation for the day."""

    name: str = Field(..., description="Real restaurant, bistro, market, or cafe name")
    meal_type: str = Field(
        ...,
        description="One of: 'breakfast', 'lunch', 'dinner', or 'cafe'",
    )
    notes: str = Field(..., description="Recommended local dishes, atmosphere, and timing fit")
    cost_per_person: float | None = Field(
        default=None,
        ge=0,
        description="Realistic meal cost in USD per person",
    )


class AgentDayDraft(BaseModel):
    """Complete morning-to-night structured plan for one day."""

    day_index: int = Field(..., ge=1)
    city: str | None = Field(
        default=None,
        description="City where this day takes place (required for multi-city itineraries)",
    )
    theme: str = Field(..., description="Short evocative theme for the day")
    spots: list[AgentSpotDraft] = Field(
        ...,
        description=(
            "REQUIRED non-empty chronological morning-to-night spots/activities. AI dynamically decides the right count per day: "
            "typically 2-4 spots on full exploration days (morning, afternoon, sunset/evening) and 1-2 lighter "
            "spots on flight/train arrival or departure days."
        ),
    )
    meals: list[AgentMealDraft] = Field(
        ...,
        description=(
            "REQUIRED non-empty realistic daily meals (typically 2 meals: lunch + dinner on full days, or 1-2 meals on arrival/departure days)."
        ),
    )
    hotel_name: str | None = Field(
        default=None,
        description="Recommended real hotel name matching hotel_level (null on final departure day if flying home)",
    )
    hotel_cost_per_night: float | None = Field(
        default=None,
        ge=0,
        description="Realistic nightly room rate in USD (per room)",
    )
    transport_mode: str | None = Field(
        default=None,
        description="Primary local transport mode for the day: 'walking', 'metro', 'tram', 'bus', or 'taxi'",
    )
    transport_cost_per_person: float | None = Field(
        default=None,
        ge=0,
        description="Realistic total daily local transport cost in USD per person (0 for walking)",
    )
    daily_note: str = Field(
        ...,
        description="Brief morning-to-night pacing, weather, and logistics note for the day",
    )


class AgentPlannerDraft(BaseModel):
    """Full structured output from the worldwide multi-city AI travel agent."""

    summary: str = Field(..., description="Short overview of the entire trip (including route & highlights)")
    tips: list[str] = Field(default_factory=list, description="Practical travel tips")
    packing_tips: list[str] = Field(
        default_factory=list,
        description="Multi-climate packing, timezone/jet-lag, and travel readiness tips tailored to the stops",
    )
    intercity_legs: list[AgentIntercityLegDraft] = Field(
        default_factory=list,
        description="All door-to-door inter-city travel legs (origin->stop1, stop1->stop2, ..., last_stop->origin)",
    )
    days: list[AgentDayDraft] = Field(default_factory=list)
    _verified_places_by_city: dict[str, list[dict[str, Any]]] = PrivateAttr(default_factory=dict)


class ItineraryCritique(BaseModel):
    """Structured rubric evaluation from the siloed Critic / Verifier."""

    weather_score: int = Field(
        ...,
        ge=1,
        le=5,
        description="1-5: Alignment of daily attractions and transport modes with each city's real weather forecast.",
    )
    budget_score: int = Field(
        ...,
        ge=1,
        le=5,
        description="1-5: Realism of USD unit costs + inter-city fares and alignment of computed group total with target budget.",
    )
    notes_score: int = Field(
        ...,
        ge=1,
        le=5,
        description="1-5: Adherence to route stops, per-city day counts (if specified), transport preference, dietary/memory needs, and special_notes.",
    )
    grounding_score: int = Field(
        ...,
        ge=1,
        le=5,
        description="1-5: Grounding of venues, restaurants, and inter-city logistics in retrieved guides, places, and route checks.",
    )
    passed: bool = Field(
        ...,
        description="True only if all scores are >= 4 and there are no major weather, feasibility, budget, or constraint violations.",
    )
    issues: list[str] = Field(
        default_factory=list,
        description="Concrete, day- or leg-specific issues found (empty list if passed).",
    )
    revision_feedback: str = Field(
        default="",
        description="Actionable instructions for revising the itinerary if passed is False.",
    )


def extract_raw_text(response: object) -> str:
    raw_text = getattr(response, "content", "")
    if isinstance(raw_text, list):
        return "".join(
            item.get("text", "") if isinstance(item, dict) else str(item)
            for item in raw_text
        )
    return str(raw_text)


def extract_json_object(raw_text: str) -> str | None:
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


def is_non_retryable_llm_error(exc: Exception) -> bool:
    """Return True when retrying the same LLM client (e.g., auth/credentials failure) cannot succeed."""
    exc_name = type(exc).__name__.lower()
    exc_msg = str(exc).lower()
    return (
        "credential" in exc_name
        or "googleauth" in exc_name
        or "unauthenticated" in exc_name
        or "permissiondenied" in exc_name
        or "default credentials were not found" in exc_msg
        or "could not automatically determine credentials" in exc_msg
        or "unauthenticated" in exc_msg
        or "api key not valid" in exc_msg
    )


def invoke_structured(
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
            if bundle.get("parsing_error"):
                logger.warning(
                    "Structured %s parsing_error: %s",
                    schema_cls.__name__,
                    bundle["parsing_error"],
                )
            raw_msg = bundle.get("raw")
            if raw_msg is not None:
                json_text = extract_json_object(extract_raw_text(raw_msg))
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
        if is_non_retryable_llm_error(exc):
            logger.error(
                "Structured %s aborted due to non-retryable LLM/auth error: %s: %s",
                schema_cls.__name__,
                type(exc).__name__,
                exc,
            )
            return None
        logger.warning(
            "Structured %s failed, trying JSON fallback: %s: %s",
            schema_cls.__name__,
            type(exc).__name__,
            exc,
        )

    t1 = time.monotonic()
    try:
        schema_hint = HumanMessage(
            content=(
                "Return ONLY a single valid JSON object (no markdown fences, no commentary) "
                f"strictly matching this JSON schema:\n{json.dumps(schema_cls.model_json_schema(), ensure_ascii=False)}"
            )
        )
        response = llm.invoke([*messages, schema_hint])
        duration_ms = int(round((time.monotonic() - t1) * 1000))
        if tracker is not None:
            tracker.record_llm_call(f"{step_name}_fallback", duration_ms, response)
        json_text = extract_json_object(extract_raw_text(response))
        if json_text is not None:
            return schema_cls.model_validate(json.loads(json_text))
        logger.warning("%s fallback JSON extraction returned None.", schema_cls.__name__)
    except Exception as fallback_exc:
        logger.warning(
            "%s JSON fallback failed: %s: %s",
            schema_cls.__name__,
            type(fallback_exc).__name__,
            fallback_exc,
        )
    return None


def repair_empty_days_if_needed(
    llm,
    draft: AgentPlannerDraft,
    final_messages: list[BaseMessage],
    day_count: int,
    target_lang_name: str,
    target_lang: str,
    tracker: AgentRunTracker | None = None,
    structured_invoker: Callable[..., Any] = invoke_structured,
) -> AgentPlannerDraft:
    """Repair any draft days whose spots or meals lists came back empty."""
    empty_days = [d.day_index for d in draft.days if not d.spots or not d.meals]
    if not empty_days:
        return draft

    logger.info("Draft had empty spots/meals on days %s; requesting completion.", empty_days)
    repair_prompt = HumanMessage(
        content=build_empty_days_repair_prompt(
            empty_days=empty_days,
            draft_dump=draft.model_dump(mode="json"),
            day_count=day_count,
            target_lang_name=target_lang_name,
            target_lang=target_lang,
        )
    )
    repaired = structured_invoker(
        llm,
        AgentPlannerDraft,
        [*final_messages, repair_prompt],
        step_name="repair_empty_days",
        tracker=tracker,
    )
    if repaired is None or len(repaired.days) != day_count:
        return draft
    repaired_empty_days = [d.day_index for d in repaired.days if not d.spots or not d.meals]
    if len(repaired_empty_days) < len(empty_days):
        return repaired
    return draft
