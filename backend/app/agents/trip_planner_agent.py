from __future__ import annotations

import json
import logging
import time
from typing import TYPE_CHECKING, TypeVar

from pydantic import BaseModel, Field

from app.agents.tools.rag_tool import get_destination_guide_context
from app.core.config import (
    GOOGLE_CLOUD_LOCATION,
    GOOGLE_CLOUD_PROJECT,
    LLM_API_KEY,
    LLM_MAX_RETRIES,
    LLM_MODEL,
    LLM_TIMEOUT_SECONDS,
    LLM_USE_VERTEXAI,
    resolve_vertex_credentials,
)
from app.core.i18n import get_language_name, resolve_language
from app.schemas.trip import DayPlan, TripEditRequest, TripRequest

if TYPE_CHECKING:
    from app.services.observability_service import AgentRunTracker


logger = logging.getLogger(__name__)
T = TypeVar("T", bound=BaseModel)


class PlannerDayDraft(BaseModel):
    """Structured draft for a single day returned by the LLM."""

    day_index: int = Field(..., ge=1)
    theme: str = Field(..., description="Short theme for the day, e.g., 'Historic Old Town Walk' or 'Art & Riverside Sunset'.")
    spot_name: str = Field(..., description="Name of the main attraction for the day")
    spot_description: str = Field(..., description="Brief reason for recommending the attraction")
    ticket_cost_per_person: float | None = Field(
        default=None,
        ge=0,
        description="Realistic attraction entry fee in USD per person (0 for free squares, old towns, parks, or viewpoints)",
    )
    meal_name: str = Field(..., description="Name of the meal or restaurant for the day")
    meal_notes: str = Field(..., description="Brief notes about the meal")
    meal_cost_per_person: float | None = Field(
        default=None,
        ge=0,
        description="Realistic meal cost in USD per person for this city and restaurant",
    )
    hotel_name: str | None = Field(
        default=None,
        description="Recommended real hotel or neighborhood stay name matching the requested hotel_level",
    )
    hotel_cost_per_night: float | None = Field(
        default=None,
        ge=0,
        description="Realistic nightly room rate in USD (per room, not per person) for this city and hotel_level",
    )
    transport_mode: str | None = Field(
        default=None,
        description="Best local transport mode for the day, e.g., 'walking', 'tram', 'metro', 'bus', or 'taxi'",
    )
    transport_cost_per_person: float | None = Field(
        default=None,
        ge=0,
        description="Realistic daily local transport cost in USD per person (0 for walking)",
    )
    daily_note: str = Field(..., description="A brief planning note for the day")


class PlannerDraft(BaseModel):
    """Structured trip draft consumed by trip_service.py."""

    summary: str = Field(..., description="Short overview of the entire trip")
    tips: list[str] = Field(default_factory=list, description="Travel tips")
    days: list[PlannerDayDraft] = Field(default_factory=list)


class DayEditDraft(BaseModel):
    """Structured draft for editing a single day returned by the LLM."""

    theme: str = Field(..., description="Edited theme for the day")
    spot_name: str = Field(..., description="Edited name of the main attraction for the day")
    spot_description: str = Field(..., description="Edited description of the attraction")
    spot_estimated_cost: float | None = Field(
        default=None,
        ge=0,
        description="Updated realistic total ticket cost in USD for the traveling group (0 if free)",
    )
    meal_name: str = Field(..., description="Edited name of the meal or restaurant for the day")
    meal_notes: str = Field(..., description="Edited notes about the meal")
    meal_estimated_cost: float | None = Field(
        default=None,
        ge=0,
        description="Updated realistic total meal cost in USD for the traveling group",
    )
    transport_mode: str | None = Field(
        default=None,
        description="Updated local transport mode, e.g., 'walking', 'tram', 'metro', 'bus', or 'taxi'",
    )
    transport_estimated_cost: float | None = Field(
        default=None,
        ge=0,
        description="Updated realistic total local transport cost in USD for the traveling group",
    )
    daily_note: str = Field(..., description="Edited planning note for the day")


def _normalize_day_edit_payload(payload: dict) -> dict:
    """Support both flat and nested day edit payload formats."""
    if "spot_name" in payload and "meal_name" in payload and "daily_note" in payload:
        return payload

    normalized = dict(payload)

    spots = payload.get("spots")
    if isinstance(spots, list) and spots:
        first_spot = spots[0] or {}
        normalized.setdefault("spot_name", first_spot.get("name", ""))
        normalized.setdefault("spot_description", first_spot.get("description", ""))
        if "estimated_cost" in first_spot:
            normalized.setdefault("spot_estimated_cost", first_spot.get("estimated_cost"))

    meals = payload.get("meals")
    if isinstance(meals, list) and meals:
        first_meal = meals[0] or {}
        normalized.setdefault("meal_name", first_meal.get("name", ""))
        normalized.setdefault("meal_notes", first_meal.get("notes", ""))
        if "estimated_cost" in first_meal:
            normalized.setdefault("meal_estimated_cost", first_meal.get("estimated_cost"))

    transport = payload.get("transport")
    if isinstance(transport, list) and transport:
        first_transport = transport[0] or {}
        if "mode" in first_transport:
            normalized.setdefault("transport_mode", first_transport.get("mode"))
        if "estimated_cost" in first_transport:
            normalized.setdefault("transport_estimated_cost", first_transport.get("estimated_cost"))

    notes = payload.get("notes")
    if isinstance(notes, list) and notes:
        normalized.setdefault("daily_note", notes[-1] or "")

    return normalized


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


def collect_trip_context(
    destination: str,
    preferences: list[str] | None = None,
    pace: str | None = None,
    special_notes: str | None = None,
    top_k: int = 5,
) -> list[str]:
    """Collect local guide segments needed for trip planning."""
    return get_destination_guide_context(
        destination=destination,
        preferences=preferences,
        pace=pace,
        special_notes=special_notes,
        top_k=top_k,
    )


def _build_genai_client():
    """
    Create a google-genai Client configured for GCP Vertex AI (using ADC, no API key required)
    or Gemini Developer API (if GOOGLE_GENAI_USE_VERTEXAI=false and LLM_API_KEY is set).
    """
    try:
        from google import genai
        from google.genai import types
    except ImportError:
        logger.warning("google-genai package is not installed; falling back to rule-based planner.")
        return None

    # HttpOptions.timeout is specified in milliseconds.
    http_options = types.HttpOptions(timeout=LLM_TIMEOUT_SECONDS * 1000)

    if LLM_USE_VERTEXAI and resolve_vertex_credentials():
        if not GOOGLE_CLOUD_PROJECT:
            logger.warning("GOOGLE_CLOUD_PROJECT is not set for Vertex AI.")
            if not LLM_API_KEY:
                return None
        else:
            return genai.Client(
                vertexai=True,
                project=GOOGLE_CLOUD_PROJECT,
                location=GOOGLE_CLOUD_LOCATION or "global",
                http_options=http_options,
            )

    if not LLM_API_KEY:
        return None

    return genai.Client(
        api_key=LLM_API_KEY,
        http_options=http_options,
    )


def _generate_structured(
    *,
    system_prompt: str,
    user_prompt: str,
    response_model: type[T],
    normalizer=None,
    step_name: str = "structured_call",
    tracker: AgentRunTracker | None = None,
) -> T | None:
    """Invoke Gemini via google-genai with native Pydantic response_schema and retries."""
    client = _build_genai_client()
    if client is None:
        return None

    from google.genai import types

    config = types.GenerateContentConfig(
        system_instruction=system_prompt,
        temperature=0.3,
        response_mime_type="application/json",
        response_schema=response_model,
    )

    attempts = max(LLM_MAX_RETRIES, 0) + 1
    for attempt in range(1, attempts + 1):
        t0 = time.monotonic()
        try:
            logger.info(
                "Invoking Gemini model=%s (vertexai=%s, project=%s, location=%s, attempt=%d/%d)",
                LLM_MODEL,
                LLM_USE_VERTEXAI,
                GOOGLE_CLOUD_PROJECT,
                GOOGLE_CLOUD_LOCATION,
                attempt,
                attempts,
            )
            response = client.models.generate_content(
                model=LLM_MODEL,
                contents=user_prompt,
                config=config,
            )
            duration_ms = int(round((time.monotonic() - t0) * 1000))
            if tracker is not None:
                tracker.record_llm_call(step_name, duration_ms, response)

            parsed = getattr(response, "parsed", None)
            if isinstance(parsed, response_model):
                return parsed
            if parsed is not None:
                payload = parsed if isinstance(parsed, dict) else parsed.model_dump()
                if normalizer is not None:
                    payload = normalizer(payload)
                return response_model.model_validate(payload)

            raw_text = getattr(response, "text", "") or ""
            json_text = _extract_json_object(raw_text)
            if json_text is None:
                raise ValueError(f"Model returned no parseable JSON. Preview: {raw_text[:300]}")

            payload = json.loads(json_text)
            if normalizer is not None and isinstance(payload, dict):
                payload = normalizer(payload)
            return response_model.model_validate(payload)
        except Exception as exc:
            logger.warning(
                "Gemini structured invocation failed (attempt %d/%d): %s: %s",
                attempt,
                attempts,
                type(exc).__name__,
                exc,
            )

    return None


def generate_planner_draft(
    request: TripRequest,
    rag_contexts: list[str],
    day_count: int,
) -> PlannerDraft | None:
    """Generate a structured trip draft with realistic unit costs via Vertex AI / Gemini."""
    target_lang = resolve_language(request.language)
    target_lang_name = get_language_name(target_lang)
    guide_context = "\n\n".join(rag_contexts) if rag_contexts else "No local context"

    system_prompt = (
        "You are an expert European travel planning assistant. "
        "Generate a concise, realistic structured travel draft in Europe following the user's destination, "
        "budget, traveler count, pace, hotel level, and local guide context. "
        "Provide realistic USD unit prices for the specific destination city—do not invent arbitrary prices. "
        "Use 0 for free public squares, old towns, parks, beaches, and viewpoints. "
        "Recommend real, well-known hotels (or realistic neighborhood boutique hotels) and practical local "
        "transport modes (walking, tram, metro, bus, or taxi) appropriate for the city. "
        "If the user explicitly states specific requests in Additional Notes (e.g., watching the sunset, "
        "sleeping in, photography, dietary limits), incorporate them directly into the daily attractions and notes. "
        f"Write all user-facing text (`summary`, `tips`, `theme`, `spot_description`, `meal_notes`, `daily_note`) "
        f"in natural, idiomatic {target_lang_name} ({target_lang}), keeping JSON keys and `transport_mode` in English."
    )

    human_prompt = f"""
Destination: {request.destination}
Start Date: {request.start_date.isoformat()}
End Date: {request.end_date.isoformat()}
Day Count: {day_count}
Travelers: {request.travelers}
Total Target Budget (USD): {request.budget}
Preferences: {', '.join(request.preferences) if request.preferences else 'No special preferences'}
Pace: {request.pace or 'Moderate'}
Dietary Preferences: {', '.join(request.dietary_preferences) if request.dietary_preferences else 'None'}
Hotel Level: {request.hotel_level or 'Comfortable'}
Additional Notes: {request.special_notes or 'None'}

Local Guide Context:
{guide_context}

Requirements:
1. Output an overall summary and concise, practical travel tips.
2. Output the daily draft for exactly {day_count} days, with day_index sequentially numbered from 1 to {day_count}.
3. For each day, include one main attraction, one meal recommendation, a real hotel suggestion matching {request.hotel_level or 'Comfortable'}, a practical transport_mode, and one daily_note.
4. Provide realistic USD unit estimates for {request.destination}:
   - ticket_cost_per_person (0 if free)
   - meal_cost_per_person
   - hotel_cost_per_night (per room per night; keep the same hotel across consecutive nights if sensible)
   - transport_cost_per_person (0 if walking)
5. Try to keep the total trip realistic for {request.travelers} traveler(s) within the ${request.budget:.0f} budget when possible, without fabricating unrealistically cheap prices.
6. Specific requests in Additional Notes (such as watching the sunset or sleeping in) must be reflected directly in the days section, not just in tips.
7. Dining recommendations should prioritize restaurants or dishes that appeared in the Local Guide Context.
"""

    result = _generate_structured(
        system_prompt=system_prompt,
        user_prompt=human_prompt,
        response_model=PlannerDraft,
    )
    if result is None:
        return None

    if len(result.days) != day_count:
        logger.warning(
            "Structured result day count mismatch: expected=%d, actual=%d",
            day_count,
            len(result.days),
        )
        return None

    return result


def generate_day_edit_draft(
    request: TripEditRequest,
    target_day: DayPlan,
    tracker: AgentRunTracker | None = None,
) -> DayEditDraft | None:
    """Use Vertex AI / Gemini structured output to generate a single-day edit draft."""
    current_day_payload = {
        "day_index": target_day.day_index,
        "date": target_day.date.isoformat() if target_day.date else None,
        "theme": target_day.theme,
        "spots": [spot.model_dump(mode="json") for spot in target_day.spots],
        "meals": [meal.model_dump(mode="json") for meal in target_day.meals],
        "transport": [t.model_dump(mode="json") for t in target_day.transport],
        "notes": list(target_day.notes),
    }

    current_itinerary_payload = request.current_itinerary.model_dump(mode="json")

    system_prompt = (
        "You are a travel itinerary editing assistant. "
        "According to the user's editing instructions, rewrite only the core arrangements for the target day. "
        "Keep the edited result aligned with the itinerary's city, budget scale, and style, and update "
        "the estimated costs in USD (for the same traveling group size as the existing itinerary) and transport_mode realistically."
    )

    human_prompt = f"""
Current completed itinerary:
{json.dumps(current_itinerary_payload, ensure_ascii=False, indent=2)}

Edited target day:
{json.dumps(current_day_payload, ensure_ascii=False, indent=2)}

User instruction: {request.user_instruction}
Edit scope: {request.edit_scope or 'Not specified'}
Constraints to preserve: {', '.join(request.preserve_constraints) if request.preserve_constraints else 'None'}

Requirements:
1. Only output the edited result for the target day.
2. If the user requests a "more relaxed" or "less crowded" experience, reduce fixed attraction pressure and make notes natural.
3. Update spot_estimated_cost (0 if switching to a free spot/viewpoint), meal_estimated_cost, transport_mode, and transport_estimated_cost realistically for the city and group.
4. Maintain the original itinerary's city, style, dining tone, and budget structure.
"""

    return _generate_structured(
        system_prompt=system_prompt,
        user_prompt=human_prompt,
        response_model=DayEditDraft,
        normalizer=_normalize_day_edit_payload,
        step_name="day_edit",
        tracker=tracker,
    )