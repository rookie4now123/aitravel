from __future__ import annotations

import json
import logging
import math
import time
from typing import Any, Callable

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage
from pydantic import BaseModel, Field, PrivateAttr

from app.agents.tools.intercity_tool import plan_intercity_route
from app.agents.tools.local_guide_tool import search_local_guide
from app.agents.tools.places_tool import search_places
from app.agents.tools.weather_tool import fetch_weather_forecast
from app.agents.tools.wikivoyage_tool import fetch_wikivoyage_guide
from app.core.config import (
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
from app.schemas.trip import TripRequest
from app.services.observability_service import AgentRunTracker
from app.core.i18n import get_language_name, resolve_language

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
    """Structured rubric evaluation from the siloed Critic / Verifier (Book Ch. 6 & 9)."""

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


def _is_non_retryable_llm_error(exc: Exception) -> bool:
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


def _build_chat_llm():
    """Create ChatGoogleGenerativeAI instance using Vertex AI or API key."""
    try:
        from langchain_google_genai import ChatGoogleGenerativeAI
    except ImportError:
        logger.warning("langchain-google-genai is not installed.")
        return None

    if LLM_USE_VERTEXAI and GOOGLE_CLOUD_PROJECT and resolve_vertex_credentials():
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
            if bundle.get("parsing_error"):
                logger.warning(
                    "Structured %s parsing_error: %s",
                    schema_cls.__name__,
                    bundle["parsing_error"],
                )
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
        if _is_non_retryable_llm_error(exc):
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
        json_text = _extract_json_object(_extract_raw_text(response))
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


def _describe_route_plan(request: TripRequest) -> tuple[str, list[tuple[str, str]]]:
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


def _compute_draft_group_cost(draft: AgentPlannerDraft, travelers: int) -> dict[str, float]:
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


def _critique_planner_draft(
    llm,
    request: TripRequest,
    draft: AgentPlannerDraft,
    tool_observations: dict[str, list[str]],
    tracker: AgentRunTracker | None = None,
) -> ItineraryCritique | None:
    """Siloed Critic / Verifier step (Book Ch. 6 & 9) for worldwide single- and multi-city plans."""
    cost_summary = _compute_draft_group_cost(draft, request.travelers)
    route_str, expected_legs = _describe_route_plan(request)
    weather_context = "\n".join(tool_observations.get("weather", [])) or "No weather tool data captured."
    places_context = "\n".join(tool_observations.get("places", [])[:4]) or "No place verification data captured."
    routes_context = "\n".join(tool_observations.get("routes", [])) or "No inter-city route tool data captured."

    stops_spec = [
        f"{s.city} ({s.days} days requested)" if s.days else f"{s.city} (AI-allocated days)"
        for s in request.destinations
    ]

    critic_system = (
        "You are a strict, impartial Worldwide Travel Itinerary Verifier and Quality Critic.\n"
        "Evaluate the proposed travel draft against the user's route, inter-city feasibility, real weather forecasts, "
        "exact computed group budget (including flights/trains/cars/vessels), and retrieved place data using a 1-5 rubric:\n"
        "  1 = Poor / major violation, 2 = Bad, 3 = Mediocre / partial miss, 4 = Good, 5 = Excellent.\n"
        "Set `passed = True` ONLY if all 4 scores are >= 4 and there are no major violations:\n"
        "- Route & Transport violation: missing a requested destination, ignoring exact per-city days when specified, "
        "missing required origin/return legs, or proposing an impossible mode (e.g., driving across an ocean).\n"
        "- Weather violation: scheduling an outdoor-only beach/park/walk on a heavy rain, storm, or snow day.\n"
        "- Budget violation: computed group total exceeds target budget by more than 15% when budget > 0 "
        "(unless target budget is genuinely impossible for international airfare + nights/travelers, in which case note it clearly).\n"
        "- Notes/constraint violation: ignoring explicit special_notes, dietary_preferences, or user memories.\n"
        "- Grounding violation: vague placeholder names like 'Local Restaurant 1' or fake venues.\n"
        "- Schedule completeness & timing violation:\n"
        "  * A full non-transit day that only schedules 1 brief 2-hour spot leaving the rest of the day empty.\n"
        "  * Chronologically impossible or overlapping times (e.g., scheduling a 'sunset view' at 10:00 AM, or 4 major museums in one day).\n"
        "  * Missing lunch/dinner on a full day, or overcrowding a long-haul flight arrival day."
    )

    critic_human = f"""
USER REQUEST:
- Route: {route_str}
- Destination Stops: {', '.join(stops_spec)}
- Expected Inter-City Legs: {expected_legs}
- Preferred Inter-City Transport: {request.intercity_transport}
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

INTER-CITY ROUTE FEASIBILITY DATA:
{routes_context[:2500]}

WEATHER FORECASTS RETRIEVED BY TOOLS:
{weather_context[:2500]}

VERIFIED PLACES RETRIEVED BY TOOLS:
{places_context[:2500]}

PROPOSED ITINERARY DRAFT:
{json.dumps(draft.model_dump(mode="json"), ensure_ascii=False, indent=2)}

Evaluate strictly against all 4 rubric criteria and provide concrete day/leg revision_feedback if `passed` is False.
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


def _repair_empty_days_if_needed(
    llm,
    draft: AgentPlannerDraft,
    final_messages: list[BaseMessage],
    day_count: int,
    target_lang_name: str,
    target_lang: str,
    tracker: AgentRunTracker | None = None,
) -> AgentPlannerDraft:
    """Repair any draft days whose spots or meals lists came back empty."""
    empty_days = [d.day_index for d in draft.days if not d.spots or not d.meals]
    if not empty_days:
        return draft

    logger.info("Draft had empty spots/meals on days %s; requesting completion.", empty_days)
    repair_prompt = HumanMessage(
        content=(
            f"Your previous JSON draft left `spots` or `meals` empty on day(s) {empty_days}.\n\n"
            f"Previous Draft:\n{json.dumps(draft.model_dump(mode='json'), ensure_ascii=False, indent=2)}\n\n"
            f"Populate real, verified morning-to-night `spots` (with HH:MM `start_time`/`end_time`) "
            f"and `meals` for EVERY single day from 1 to {day_count}, preserving the existing populated days and `intercity_legs`. "
            f"Write all user-facing text in {target_lang_name} ({target_lang}), keeping JSON keys and transport mode enums in English."
        )
    )
    repaired = _invoke_structured(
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


def run_travel_planner_agent(
    request: TripRequest,
    day_count: int,
    on_event: EventCallback | None = None,
    tracker: AgentRunTracker | None = None,
    user_memories: list[str] | None = None,
) -> tuple[AgentPlannerDraft | None, list[str]]:
    """
    Run the worldwide, door-to-door, tool-calling travel planning agent with:
      - Tool 1: fetch_weather_forecast (real-time weather per stop)
      - Tool 2: search_local_guide (curated local Markdown RAG, hybrid semantic search)
      - Tool 3: fetch_wikivoyage_guide (live global Wikivoyage travel guide, cached)
      - Tool 4: search_places (global venue verification via Google Places / Nominatim)
      - Tool 5: plan_intercity_route (global flights/trains/cars/vessels feasibility & distances)
      - Siloed Critic / Verifier + 1-pass revision loop.
    """
    target_lang = resolve_language(request.language)
    target_lang_name = get_language_name(target_lang)
    agent_notes: list[str] = []
    route_str, expected_legs = _describe_route_plan(request)

    _emit(
        on_event,
        "progress",
        {
            "stage": "agent_start",
            "message": f"Starting AI travel planner for {route_str} ({day_count} days)...",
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

    stops_lines = [
        f"  - {s.city}: {s.days} day(s) explicitly requested"
        if s.days is not None
        else f"  - {s.city}: days not specified (allocate smartly)"
        for s in request.destinations
    ]
    legs_text = (
        "\n".join(f"  - Leg {i + 1}: {a} -> {b}" for i, (a, b) in enumerate(expected_legs))
        if expected_legs
        else "  - None (single destination without departure city)"
    )
    memory_block = (
        "\n".join(f"- {m}" for m in user_memories)
        if user_memories
        else "None"
    )
    language_rule = (
    f"\nLANGUAGE RULES (CRITICAL):\n"
    f"- Write ALL user-facing text fields (`summary`, `theme`, `spot_description`, `meal_notes`, "
    f"`daily_note`, `tips`, `packing_tips`, and `intercity_legs[].notes`) in natural, idiomatic {target_lang_name} ({target_lang}).\n"
    f"- Keep ALL JSON keys, ISO dates (YYYY-MM-DD), and enum transport modes (`flight`, `train`, `car`, `vessel`, "
    f"`walking`, `tram`, `metro`, `bus`, `taxi`) strictly in English.\n"
    f"- When calling tools (`plan_intercity_route`, `fetch_weather_forecast`, `search_local_guide`, "
    f"`fetch_wikivoyage_guide`, `search_places`), ALWAYS pass standard English/international city names "
    f"(e.g., 'Warsaw', 'Munich', 'Vienna', 'Miami') so geocoding, weather, and caches resolve reliably."
)

    system_prompt = (
        "You are an autonomous, worldwide, door-to-door AI travel planning agent.\n"
        "You plan single-city, 2-city round-trip (e.g., Warsaw -> Miami -> Warsaw), and multi-city "
        "global itineraries (e.g., Warsaw -> Miami -> Los Angeles -> Warsaw) across all continents.\n"
        "You have 5 tools:\n"
        "  1. `plan_intercity_route(from_city, to_city, preferred_mode)` — real distance, duration, feasibility, and USD fare for flight/train/car/vessel.\n"
        "  2. `fetch_weather_forecast(city)` — real 7-day weather forecast worldwide.\n"
        "  3. `search_local_guide(city, topic)` — curated local guides (hybrid semantic RAG).\n"
        "  4. `fetch_wikivoyage_guide(city, focus)` — live community travel guide for ANY city worldwide.\n"
        "  5. `search_places(query, city)` — verify real venues, museums, beaches, restaurants, and hotels.\n\n"
        "AGENT PROCESS:\n"
        "1. If there are inter-city legs (origin -> stop1, stop1 -> stop2, ..., return to origin), ALWAYS call "
        "`plan_intercity_route` for each leg using the user's preferred mode (defaulting to 'flight' for long-haul/overseas, "
        "or 'train'/'car'/'vessel' when requested and feasible). Respect feasibility warnings (never drive across oceans!).\n"
        "2. ALWAYS call `fetch_weather_forecast(city)` for EACH destination city (and origin if multi-climate packing helps).\n"
        "3. For each destination city, check `search_local_guide(city, topic)` first; if `found: false` or more depth is needed, "
        "call `fetch_wikivoyage_guide(city, focus)`.\n"
        "4. Call `search_places(query, city)` to verify real venues/restaurants in each destination city.\n"
        "5. Complete Morning-to-Night Daily Scheduling (AI-Judged Pacing):\n"
        "   - Do NOT output just 1 landmark at 10:00-12:00! Design a realistic, complete morning-to-night flow for every day.\n"
        "   - If the user specified exact days per city, follow them strictly; otherwise split total days proportionally based on city size and transit time.\n"
        "   - Dynamically judge the right number of spots per day based on context:\n"
        "     * Full exploration days: typically 2-4 chronological spots covering morning, afternoon, and sunset/evening\n"
        "       (e.g., relaxed pace or huge museum = 2-3 unhurried spots; moderate/compact pace = 3-4 well-grouped spots).\n"
        "     * Arrival, departure, or long inter-city transfer days: 1-2 lighter spots timed realistically around flight/train times.\n"
        "   - Include 2 realistic meals per full day (typically `lunch` + `dinner`, and optional `breakfast` or `cafe`),\n"
        "     or 1-2 meals on partial arrival/departure days.\n"
        "   - Assign realistic, non-overlapping, chronological `start_time` and `end_time` (24h `HH:MM`) to every spot:\n"
        "     * Never schedule a sunset viewpoint at 10:00 AM! Match real seasonal sunset times (e.g., ~16:00-17:30 in winter Europe).\n"
        "     * Respect user notes (e.g., 'don't wake up early' -> start at 10:00 or 10:30, not 08:30).\n"
        "   - Match indoor vs. outdoor attractions and local transport to each city's real weather forecast.\n"
        "6. Provide realistic city-specific USD unit prices (0 for free parks/beaches/squares) and concise multi-climate `packing_tips`.\n"
        +language_rule
    )

    human_prompt = f"""
Plan a complete {day_count}-day trip with the following requirements:
- Full Route: {route_str}
- Departure Origin: {request.origin or 'Not specified (start directly at destination)'}
- Return to Origin: {request.return_to_origin if request.origin else False}
- Preferred Inter-City Transport: {request.intercity_transport}
- Destination Stops:
{chr(10).join(stops_lines)}
- Required Inter-City Legs to Check & Include:
{legs_text}
- Start Date: {request.start_date.isoformat()}
- End Date: {request.end_date.isoformat()}
- Travelers: {request.travelers}
- Total Target Budget (USD): {request.budget}
- Preferences: {', '.join(request.preferences) if request.preferences else 'No special preferences'}
- Pace: {request.pace or 'Moderate'}
- Dietary Preferences: {', '.join(request.dietary_preferences) if request.dietary_preferences else 'None'}
- Hotel Level: {request.hotel_level or 'Comfortable'}
- Additional Notes: {request.special_notes or 'None'}

Remembered User Preferences (respect dietary & style habits unless overridden above):
{memory_block}

First use your tools to check inter-city routes, weather for each destination, city travel guides, and key venues, then outline your door-to-door plan.
"""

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

            for idx, call in enumerate(tool_calls):
                tool_name = str(call.get("name", ""))
                tool_args = call.get("args") if isinstance(call.get("args"), dict) else {}
                tool_id = str(call.get("id") or f"call_{step}_{idx}_{tool_name}")

                friendly_label = TOOL_PROGRESS_LABELS.get(tool_name, f"Running {tool_name}")
                detail_hint = ""
                if tool_name == "plan_intercity_route":
                    detail_hint = f" ({tool_args.get('from_city', '')} → {tool_args.get('to_city', '')})"
                elif tool_args.get("city"):
                    detail_hint = f" ({tool_args.get('city')})"

                _emit(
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
                        "message": f"{friendly_label}{detail_hint} completed ({tool_ms} ms).",
                    },
                    tracker=tracker,
                )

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

                messages.append(ToolMessage(content=tool_output, tool_call_id=tool_id))
    except Exception as exc:
        logger.warning("Travel agent tool-calling loop failed: %s: %s", type(exc).__name__, exc)
        agent_notes.append(f"[Agent] Tool-calling failed ({type(exc).__name__}); fell back to deterministic planner.")
        return None, agent_notes

    # Step 2: Generate structured AgentPlannerDraft
    _emit(
        on_event,
        "progress",
        {
            "stage": "drafting",
            "message": f"Drafting structured {day_count}-day itinerary for {route_str}...",
        },
        tracker=tracker,
    )
    finalization_instruction = HumanMessage(
        content=(
            f"Now finalize the complete {day_count}-day itinerary as structured `AgentPlannerDraft` output.\n"
            f"Rules:\n"
            f"1. `days` must have day_index sequentially numbered from 1 to {day_count}, with `city` set on EVERY day.\n"
            f"2. Each day must contain a complete morning-to-night `spots` list (chronological non-overlapping `start_time`/`end_time`, "
            f"AI-judged 2-4 spots on full days and 1-2 spots on flight/transfer days) and a `meals` list (typically lunch + dinner).\n"
            f"3. Populate `intercity_legs` for every door-to-door leg ({expected_legs}) with exact `departure_day` "
            f"(e.g., Day 1 for outbound, transfer day for city-to-city, Day {day_count} for return) using the realistic distances, "
            f"durations, feasible modes, and USD per-person costs from `plan_intercity_route`.\n"
            f"4. Align daily attractions and local `transport_mode` with each city's weather forecast and transit/jet-lag days.\n"
            f"5. Ground attractions, restaurants, dishes, and hotels in the guides and `search_places` results.\n"
            f"6. Provide realistic USD unit prices (per-spot `ticket_cost_per_person`, per-meal `cost_per_person`, "
            f"`hotel_cost_per_night`, `transport_cost_per_person`) and 3-5 concise `packing_tips` tailored to all cities' climates & timezones.\n"
            f"7. Write all user-facing text in {target_lang_name} ({target_lang}), keeping JSON keys and transport mode enums in English."
        )
    )
    final_messages = [*messages, finalization_instruction]

    draft: AgentPlannerDraft | None = _invoke_structured(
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

    draft = _repair_empty_days_if_needed(
        llm,
        draft,
        final_messages,
        day_count,
        target_lang_name,
        target_lang,
        tracker=tracker,
    )

    # Step 3: Siloed Critic / Verifier & 1-Pass Feedback Revision (Book Ch. 6 & 9)
    for revision_round in range(MAX_REVISION_ROUNDS):
        _emit(
            on_event,
            "progress",
            {
                "stage": "critic_start",
                "message": "Quality Critic reviewing route feasibility, weather fit, budget, and preferences...",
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
                f"Output the revised, improved {day_count}-day AgentPlannerDraft addressing every issue above "
                f"while preserving day_index 1..{day_count}, per-day `city`, `intercity_legs`, and realistic USD unit pricing."
                + f"Write all user-facing text in {target_lang_name} ({target_lang}), keeping JSON keys and transport mode enums in English."
            )
        )
        revised_draft = _invoke_structured(
            llm,
            AgentPlannerDraft,
            [*final_messages, revision_prompt],
            step_name=f"revise_itinerary_round_{revision_round + 1}",
            tracker=tracker,
        )
        if revised_draft is not None and len(revised_draft.days) == day_count:
            draft = _repair_empty_days_if_needed(
                llm,
                revised_draft,
                final_messages,
                day_count,
                target_lang_name,
                target_lang,
                tracker=tracker,
            )
            print(f"[travel_agent] Revision round {revision_round + 1} applied successfully.")
            agent_notes.append(f"[Agent Revision] Applied critic feedback (round {revision_round + 1}).")
        else:
            print("[travel_agent] Revision output invalid; keeping initial draft.")
            agent_notes.append("[Agent Revision] Revision failed validation; kept initial draft.")
            break

    draft._verified_places_by_city = verified_places_by_city
    agent_notes.insert(0, f"[Agent] Generated worldwide door-to-door itinerary ({route_str}) via 5-tool + critic agent.")
    return draft, agent_notes