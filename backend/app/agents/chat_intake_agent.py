from __future__ import annotations

from datetime import date
import json
import re
from typing import Literal

from langchain_core.messages import BaseMessage, HumanMessage, SystemMessage
from pydantic import BaseModel, Field

from app.agents.travel_agent import _build_chat_llm, _invoke_structured
from app.schemas.chat import ChatMessageItem, TripSlots
from app.schemas.trip import Itinerary, DestinationStop, IntercityTransportMode
from app.services.observability_service import AgentRunTracker


class ChatTurnAnalysis(BaseModel):
    """Structured NLU output for a single user chat message."""
    origin: str | None = Field(
        default=None,
        description="Departure/home city if mentioned (e.g., 'from Warsaw' -> 'Warsaw'), else null",
    )
    destinations: list[DestinationStop] = Field(
        default_factory=list,
        description=(
            "Ordered destination stops mentioned in this message, with optional per-city days "
            "(e.g., 'Miami and Los Angeles' -> [{city:'Miami'}, {city:'Los Angeles'}]; "
            "'4 days Miami, 5 days LA' -> [{city:'Miami', days:4}, {city:'Los Angeles', days:5}])"
        ),
    )
    intent: Literal["plan_trip", "new_trip", "edit_itinerary", "question"] = Field(
        default="plan_trip",
        description=(
            "'plan_trip': providing/updating trip details or confirming to generate; "
            "'new_trip': explicitly asking to plan a different/brand-new trip instead of the existing itinerary; "
            "'edit_itinerary': requesting changes to the existing generated itinerary (e.g., change Day 2); "
            "'question': asking a question about the generated itinerary or travel info without requesting edits."
        ),
    )
    destination: str | None = Field(
        default=None,
        description="Destination city name if mentioned in this user message, otherwise null",
    )
    start_date: str | None = Field(
        default=None,
        description="Resolved ISO start date YYYY-MM-DD if stated or implied (e.g., 'next Friday'), otherwise null",
    )
    end_date: str | None = Field(
        default=None,
        description="Resolved ISO end date YYYY-MM-DD if stated or implied, otherwise null",
    )
    duration_days: int | None = Field(
        default=None,
        ge=1,
        le=30,
        description="Trip duration in days if mentioned (e.g., '4 days' -> 4), otherwise null",
    )
    travelers: int | None = Field(
        default=None,
        ge=1,
        description="Number of travelers if mentioned (e.g., 'solo' -> 1, 'couple' -> 2), otherwise null",
    )
    budget: float | None = Field(
        default=None,
        ge=0,
        description="Total trip budget in USD if mentioned (convert EUR/GBP/PLN roughly to USD if needed), otherwise null",
    )
    preferences: list[str] = Field(
        default_factory=list,
        description="Spot views, attractions, restaurants, local food, neighborhoods, or activities mentioned",
    )
    pace: str | None = Field(
        default=None,
        description="'relaxed', 'moderate', or 'compact' if mentioned, otherwise null",
    )
    dietary_preferences: list[str] = Field(
        default_factory=list,
        description="Dietary preferences/restrictions (e.g., vegetarian, halal, no seafood) if mentioned",
    )
    hotel_level: str | None = Field(
        default=None,
        description="'Economy', 'Comfort', 'Premium', or 'Luxury' if mentioned, otherwise null",
    )
    special_notes: str | None = Field(
        default=None,
        description="Specific requests such as sunset views, sleeping in, photography, specific restaurants or spots",
    )
    user_declined_optional_preferences: bool = Field(
        default=False,
        description="True if user says they have no extra preferences (e.g., 'no', 'none', 'surprise me', 'go ahead', 'just generate')",
    )
    edit_scope: str | None = Field(
        default=None,
        description="For 'edit_itinerary': target day such as 'day_1', 'day_2', 'day_3' if a specific day is mentioned, else null",
    )
    edit_instruction: str | None = Field(
        default=None,
        description="For 'edit_itinerary': concise instruction describing the exact change requested",
    )
    direct_reply: str | None = Field(
        default=None,
        description="For 'question' intent only: a helpful, accurate reply grounded in the current itinerary",
    )
    return_to_origin: bool | None = Field(
        default=None,
        description="Whether the trip ends back at origin (false for one-way, true for round-trip, null if unmentioned)",
    )
    intercity_transport: IntercityTransportMode | None = Field(
        default=None,
        description="Preferred inter-city transport mode ('auto', 'flight', 'train', 'car', 'vessel') if mentioned, else null",
    )


def _fallback_parse_chat_turn(
    user_message: str,
    has_itinerary: bool,
) -> ChatTurnAnalysis:
    """Lightweight deterministic parser when the LLM is unavailable."""
    msg = user_message.strip()
    msg_l = msg.lower()

    iso_dates = re.findall(r"\b(\d{4}-\d{2}-\d{2})\b", msg)
    start_date = iso_dates[0] if len(iso_dates) >= 1 else None
    end_date = iso_dates[1] if len(iso_dates) >= 2 else None

    duration_match = re.search(r"\b(\d{1,2})\s*days?\b", msg_l)
    duration_days = int(duration_match.group(1)) if duration_match else None

    budget_match = re.search(r"(?:\$|usd\s*|budget\s*(?:of|is|around)?\s*\$?)(\d+(?:\.\d+)?)", msg_l)
    budget = float(budget_match.group(1)) if budget_match else None

    travelers_match = re.search(r"\b(\d{1,2})\s*(?:people|persons|travelers|adults|guests)\b", msg_l)
    travelers = int(travelers_match.group(1)) if travelers_match else None

    declined = any(
        phrase in msg_l
        for phrase in ("no preference", "no preferences", "none", "skip", "go ahead", "surprise me", "just generate", "anything")
    )

    if has_itinerary and any(word in msg_l for word in ("change", "edit", "swap", "replace", "make day", "more relaxed", "instead")):
        day_match = re.search(r"\bday\s*(\d+)\b", msg_l)
        return ChatTurnAnalysis(
            intent="edit_itinerary",
            edit_scope=f"day_{day_match.group(1)}" if day_match else None,
            edit_instruction=msg,
        )

    destination = None
    dest_match = re.search(
        r"\b(?:visit(?:ing)?|travel\s+to|go(?:ing)?\s+to|trip\s+to|in|to(?!\s+(?:visit|go|travel|see|explore|book|plan)\b))\s+([a-zA-Z\u00C0-\u024F][a-zA-Z\u00C0-\u024F'\u2019-]*(?:\s+[a-zA-Z\u00C0-\u024F][a-zA-Z\u00C0-\u024F'\u2019-]*){0,2})",
        msg,
        flags=re.IGNORECASE,
    )
    if dest_match:
        stop_words = {
            "from", "starting", "start", "on", "for", "with", "budget",
            "by", "at", "this", "next", "tomorrow", "today", "between",
        }
        candidate_words: list[str] = []
        for word in dest_match.group(1).split():
            if word.lower() in stop_words:
                break
            candidate_words.append(word)
        if candidate_words:
            raw_dest = " ".join(candidate_words)
            destination = raw_dest.title() if raw_dest.islower() else raw_dest

    pace = None
    for candidate_pace in ("relaxed", "moderate", "compact"):
        if re.search(rf"\b{candidate_pace}\b", msg_l):
            pace = candidate_pace
            break

    hotel_level = None
    for label in ("Luxury", "Premium", "Comfort", "Economy"):
        if re.search(rf"\b{label.lower()}\b", msg_l):
            hotel_level = label
            break

    origin = None
    origin_match = re.search(
        r"\bfrom\s+([a-zA-Z\u00C0-\u024F][a-zA-Z\u00C0-\u024F'\u2019-]*(?:\s+[a-zA-Z\u00C0-\u024F][a-zA-Z\u00C0-\u024F'\u2019-]*){0,2})\s+to\b",
        msg,
        flags=re.IGNORECASE,
    )
    if origin_match:
        non_city_words = {
            "january", "february", "march", "april", "may", "june",
            "july", "august", "september", "october", "november", "december",
            "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
            "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
            "today", "tomorrow", "yesterday", "now", "here", "home",
        }
        raw_origin = origin_match.group(1).strip()
        if raw_origin and raw_origin.lower() not in non_city_words and not any(ch.isdigit() for ch in raw_origin):
            origin = raw_origin.title() if raw_origin.islower() else raw_origin

    intercity_transport: IntercityTransportMode | None = None
    if re.search(r"\b(?:ferry|cruise|boat|ship|vessel)\b", msg_l):
        intercity_transport = "vessel"
    elif re.search(r"\b(?:train|trains|rail|amtrak|shinkansen)\b", msg_l):
        intercity_transport = "train"
    elif re.search(r"\b(?:drive|driving|car|road\s*trip|rental car)\b", msg_l):
        intercity_transport = "car"
    elif re.search(r"\b(?:fly|flying|flight|flights|plane|by air)\b", msg_l):
        intercity_transport = "flight"

    return_to_origin: bool | None = None
    if re.search(r"\b(?:one[- ]way|no return|not returning)\b", msg_l):
        return_to_origin = False
    elif re.search(r"\bround[- ]?trip\b", msg_l):
        return_to_origin = True

    return ChatTurnAnalysis(
        intent="plan_trip",
        origin=origin,
        destination=destination,
        start_date=start_date,
        end_date=end_date,
        duration_days=duration_days,
        travelers=travelers,
        budget=budget,
        pace=pace,
        hotel_level=hotel_level,
        return_to_origin=return_to_origin,
        intercity_transport=intercity_transport,
        user_declined_optional_preferences=declined,
    )


def analyze_chat_turn(
    user_message: str,
    current_slots: TripSlots,
    history: list[ChatMessageItem],
    current_itinerary: Itinerary | None,
    asked_optional_preferences: bool,
    tracker: AgentRunTracker | None = None,
) -> ChatTurnAnalysis:
    """Use Gemini structured output to extract trip requirements, dates, and user intent."""
    llm = _build_chat_llm()
    if llm is None:
        return _fallback_parse_chat_turn(user_message, has_itinerary=current_itinerary is not None)

    today = date.today()
    recent_history = history[-8:]
    history_text = (
        "\n".join(f"{m.role.upper()}: {m.content}" for m in recent_history)
        if recent_history
        else "No previous turns."
    )

    itinerary_summary = "None"
    if current_itinerary is not None:
        days_brief = [
            {
                "day_index": d.day_index,
                "date": d.date.isoformat() if d.date else None,
                "theme": d.theme,
                "spot": d.spots[0].name if d.spots else None,
                "meal": d.meals[0].name if d.meals else None,
            }
            for d in current_itinerary.days
        ]
        itinerary_summary = json.dumps(
            {
                "trip_id": current_itinerary.trip_id,
                "destination": current_itinerary.destination,
                "estimated_budget": current_itinerary.estimated_budget,
                "budget_breakdown": current_itinerary.budget_breakdown.model_dump(mode="json"),
                "days": days_brief,
            },
            ensure_ascii=False,
            indent=2,
        )

    system_prompt = (
        "You are a precise travel-chat intake and intent-routing assistant.\n"
        f"Today's date is {today.isoformat()} ({today.strftime('%A')}).\n\n"
        "RULES:\n"
        "1. Extract ONLY fields stated or clearly implied by the user's latest message.\n"
        "   Leave unmentioned fields as null / empty list so previously collected slots are preserved.\n"
        "2. Resolve relative dates accurately using today's date:\n"
        "   - Example: if today is Sunday 2026-11-22, 'tomorrow' = 2026-11-23, 'next Friday to Sunday' = 2026-11-27 to 2026-11-29.\n"
        "   - If the user says '3 days starting Dec 5', set start_date='2026-12-05', end_date='2026-12-07', duration_days=3.\n"
        "   - If the user ONLY says '3 days' with NO start/end date, set duration_days=3 and leave start_date=null, end_date=null.\n"
        "3. Capture views, landmarks, restaurants, cuisines, and food interests inside `preferences` and/or `special_notes`.\n"
        "4. If the assistant previously asked for optional preferences (`asked_optional_preferences=True`) and the user says "
        "'no', 'none', 'nothing specific', 'surprise me', or 'go ahead', set `user_declined_optional_preferences=True`.\n"
        "5. Intent routing when an itinerary ALREADY exists:\n"
        "   - If user wants to tweak a day/spot/meal/pace -> intent='edit_itinerary', set `edit_scope` (e.g. 'day_2') and `edit_instruction`.\n"
        "   - If user wants a completely different city or brand new trip -> intent='new_trip'.\n"
        "   - If user asks a question about the current itinerary -> intent='question' and write a helpful `direct_reply`.\n"
        "   - If NO itinerary exists yet -> intent='plan_trip'.\n"
        "   - Support worldwide single-city, 2-city round-trip (e.g. 'from Warsaw to Miami and back'), and multi-city routes (e.g. 'from Warsaw to Miami and LA'). Extract `origin`, ordered `destinations` (with optional `days` per city if stated), `return_to_origin`, and `intercity_transport` ('flight', 'train', 'car', or 'vessel').\n"
    )

    human_prompt = f"""
ALREADY COLLECTED SLOTS:
{json.dumps(current_slots.model_dump(mode="json"), ensure_ascii=False, indent=2)}

ASKED_OPTIONAL_PREFERENCES_ALREADY: {asked_optional_preferences}

CURRENT GENERATED ITINERARY:
{itinerary_summary}

RECENT CONVERSATION HISTORY:
{history_text}

LATEST USER MESSAGE:
{user_message}

Extract structured ChatTurnAnalysis now.
"""

    messages: list[BaseMessage] = [
        SystemMessage(content=system_prompt),
        HumanMessage(content=human_prompt),
    ]
    result = _invoke_structured(
        llm,
        ChatTurnAnalysis,
        messages,
        step_name="chat_intake",
        tracker=tracker,
    )
    if result is None:
        return _fallback_parse_chat_turn(user_message, has_itinerary=current_itinerary is not None)
    return result