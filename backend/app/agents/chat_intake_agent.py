from __future__ import annotations
from app.core.i18n import get_language_name, resolve_language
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
    outbound_transit_hint: str | None = Field(
        default=None,
        description="Explicit outbound flight/train number and/or times stated by the user (e.g., 'CA998 19:00->01:00+1'), else null",
    )
    return_transit_hint: str | None = Field(
        default=None,
        description="Explicit return flight/train number and/or times stated by the user, else null",
    )


_MONTH_MAP: dict[str, int] = {
    "jan": 1,
    "january": 1,
    "feb": 2,
    "february": 2,
    "mar": 3,
    "march": 3,
    "apr": 4,
    "april": 4,
    "may": 5,
    "jun": 6,
    "june": 6,
    "jul": 7,
    "july": 7,
    "aug": 8,
    "august": 8,
    "sep": 9,
    "sept": 9,
    "september": 9,
    "oct": 10,
    "october": 10,
    "nov": 11,
    "november": 11,
    "dec": 12,
    "december": 12,
}

_MONTH_PATTERN = (
    r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|"
    r"jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
)

_NON_CITY_WORDS = set(_MONTH_MAP) | {
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
    "mon", "tue", "tues", "wed", "thu", "thur", "thurs", "fri", "sat", "sun",
    "today", "tomorrow", "yesterday", "tonight", "now", "here", "home",
    "next", "this", "upcoming", "weekend", "week", "month", "year", "day", "days",
    "usd", "eur", "gbp", "pln", "total", "advance", "general", "budget",
    "people", "person", "travelers", "adults", "guests",
}


def _resolve_calendar_date(
    month: int,
    day: int,
    year: int | None,
    ref_today: date,
) -> date | None:
    if year is not None:
        try:
            return date(year, month, day)
        except ValueError:
            return None

    for offset in (0, 1, 2, 3, 4):
        try:
            candidate = date(ref_today.year + offset, month, day)
        except ValueError:
            continue
        if candidate >= ref_today:
            return candidate
    return None


def _resolve_date_range(
    m1: int,
    d1: int,
    y1: int | None,
    m2: int,
    d2: int,
    y2: int | None,
    ref_today: date,
) -> tuple[str, str] | None:
    start_dt = _resolve_calendar_date(m1, d1, y1, ref_today)
    if start_dt is None:
        return None

    if y2 is not None:
        end_dt = _resolve_calendar_date(m2, d2, y2, ref_today)
    else:
        try:
            end_dt = date(start_dt.year, m2, d2)
        except ValueError:
            end_dt = None
        if end_dt is not None and end_dt < start_dt:
            try:
                end_dt = date(start_dt.year + 1, m2, d2)
            except ValueError:
                end_dt = None

    if end_dt is None or end_dt < start_dt:
        return None
    return start_dt.isoformat(), end_dt.isoformat()


def _extract_fallback_dates(msg: str, today: date | None = None) -> tuple[str | None, str | None]:
    """Extract ISO or natural month-name travel dates from a message for deterministic fallback."""
    iso_dates = re.findall(r"\b(\d{4}-\d{2}-\d{2})\b", msg)
    if len(iso_dates) >= 2:
        return iso_dates[0], iso_dates[1]
    if len(iso_dates) == 1:
        return iso_dates[0], None

    ref_today = today or date.today()

    # Pattern 1: "Dec 20 to Dec 29", "December 20 - 29, 2026", "Dec 20 – Dec 29"
    md_range = re.search(
        rf"\b({_MONTH_PATTERN})\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?(?:\s*,?\s*(\d{{4}}))?"
        rf"\s*(?:to|[-–—]|until|through|thru)\s*"
        rf"(?:({_MONTH_PATTERN})\.?\s+)?(\d{{1,2}})(?:st|nd|rd|th)?(?:\s*,?\s*(\d{{4}}))?\b",
        msg,
        flags=re.IGNORECASE,
    )
    if md_range:
        m1 = _MONTH_MAP[md_range.group(1).lower()]
        resolved = _resolve_date_range(
            m1=m1,
            d1=int(md_range.group(2)),
            y1=int(md_range.group(3)) if md_range.group(3) else None,
            m2=_MONTH_MAP[md_range.group(4).lower()] if md_range.group(4) else m1,
            d2=int(md_range.group(5)),
            y2=int(md_range.group(6)) if md_range.group(6) else None,
            ref_today=ref_today,
        )
        if resolved is not None:
            return resolved

    # Pattern 2: "20 Dec to 29 Dec" or "20 - 29 Dec 2026"
    dm_range = re.search(
        rf"\b(\d{{1,2}})(?:st|nd|rd|th)?(?:\s+({_MONTH_PATTERN})\.?(?:\s*,?\s*(\d{{4}}))?)?"
        rf"\s*(?:to|[-–—]|until|through|thru)\s*"
        rf"(\d{{1,2}})(?:st|nd|rd|th)?\s+({_MONTH_PATTERN})\.?(?:\s*,?\s*(\d{{4}}))?\b",
        msg,
        flags=re.IGNORECASE,
    )
    if dm_range:
        m2 = _MONTH_MAP[dm_range.group(5).lower()]
        resolved = _resolve_date_range(
            m1=_MONTH_MAP[dm_range.group(2).lower()] if dm_range.group(2) else m2,
            d1=int(dm_range.group(1)),
            y1=int(dm_range.group(3)) if dm_range.group(3) else None,
            m2=m2,
            d2=int(dm_range.group(4)),
            y2=int(dm_range.group(6)) if dm_range.group(6) else None,
            ref_today=ref_today,
        )
        if resolved is not None:
            return resolved

    # Pattern 3: single date "Dec 5" or "5 Dec" (e.g. "3 days starting Dec 5")
    single_md = re.search(
        rf"\b({_MONTH_PATTERN})\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?(?:\s*,?\s*(\d{{4}}))?\b",
        msg,
        flags=re.IGNORECASE,
    )
    if single_md:
        dt = _resolve_calendar_date(
            _MONTH_MAP[single_md.group(1).lower()],
            int(single_md.group(2)),
            int(single_md.group(3)) if single_md.group(3) else None,
            ref_today,
        )
        if dt is not None:
            return dt.isoformat(), None

    single_dm = re.search(
        rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+({_MONTH_PATTERN})\.?(?:\s*,?\s*(\d{{4}}))?\b",
        msg,
        flags=re.IGNORECASE,
    )
    if single_dm:
        dt = _resolve_calendar_date(
            _MONTH_MAP[single_dm.group(2).lower()],
            int(single_dm.group(1)),
            int(single_dm.group(3)) if single_dm.group(3) else None,
            ref_today,
        )
        if dt is not None:
            return dt.isoformat(), None

    return None, None


def _fallback_parse_chat_turn(
    user_message: str,
    has_itinerary: bool,
) -> ChatTurnAnalysis:
    """Lightweight deterministic parser when the LLM is unavailable."""
    msg = user_message.strip()
    msg_l = msg.lower()

    start_date, end_date = _extract_fallback_dates(msg)

    duration_match = re.search(r"\b(\d{1,2})\s*days?\b", msg_l)
    duration_days = int(duration_match.group(1)) if duration_match else None

    budget_match = re.search(
        r"(?:(?:\$|€|£|usd\s*|eur\s*|gbp\s*|"
        r"(?:budget|budżet|budzet|presupuesto|orçamento|orcamento|予算)\s*(?:of|is|around|:)?\s*(?:\$|€|£|usd\s*|eur\s*|gbp\s*)?)"
        r"(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?))"
        r"|(?:(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(?:(?:usd|eur|gbp)\b|\$|€|£))",
        msg_l,
    )
    raw_budget = (budget_match.group(1) or budget_match.group(2)) if budget_match else None
    budget = float(raw_budget.replace(",", "")) if raw_budget else None

    travelers_match = re.search(
        r"(?:(?<!\d)(\d{1,2})\s*(?:people|persons?|travelers?|travellers?|adults?|guests?|pax|"
        r"osób|osoby|osoba|podróżnych|personas?|viajeros?|pessoas?|viajantes?|personen|reisende|personnes?|voyageurs?)\b)"
        r"|(?:(?<!\d)(\d{1,2})\s*(?:人|名))",
        msg_l,
    )
    if travelers_match:
        travelers = int(travelers_match.group(1) or travelers_match.group(2))
    elif re.search(r"\b(?:solo|alone|just me|by myself)\b", msg_l):
        travelers = 1
    elif re.search(r"\b(?:couple|two of us)\b", msg_l):
        travelers = 2
    else:
        travelers = None

    declined = any(
    phrase in msg_l
    for phrase in (
        "no preference", "no preferences", "none", "skip", "go ahead", "surprise me", "just generate",
        "brak preferencji", "bez preferencji", "generuj", "nie mam",
        "sin preferencias", "adelante",
        "sem preferências", "sem preferencias", "pode seguir",
        "keine vorlieben", "keine wünsche", "los geht",
        "aucune préférence", "aucune preference", "allez-y",
        "おまかせ", "特になし", "なし", "そのまま",
    )
)
    if has_itinerary and any(word in msg_l for word in ("change", "edit", "swap", "replace", "make day", "more relaxed", "instead")):
        day_match = re.search(r"\bday\s*(\d+)\b", msg_l)
        return ChatTurnAnalysis(
            intent="edit_itinerary",
            edit_scope=f"day_{day_match.group(1)}" if day_match else None,
            edit_instruction=msg,
        )

    destination = None
    stop_words = {
        "from", "starting", "start", "on", "for", "with", "budget",
        "by", "at", "this", "next", "tomorrow", "today", "between",
    } | _NON_CITY_WORDS
    for dest_match in re.finditer(
        r"\b(?:visit(?:ing)?|travel\s+to|go(?:ing)?\s+to|trip\s+to|in|to(?!\s+(?:visit|go|travel|see|explore|book|plan)\b))\s+([a-zA-Z\u00C0-\u024F][a-zA-Z\u00C0-\u024F'\u2019-]*(?:\s+[a-zA-Z\u00C0-\u024F][a-zA-Z\u00C0-\u024F'\u2019-]*){0,2})",
        msg,
        flags=re.IGNORECASE,
    ):
        candidate_words: list[str] = []
        for word in dest_match.group(1).split():
            if word.lower() in stop_words or any(ch.isdigit() for ch in word):
                break
            candidate_words.append(word)
        if candidate_words:
            raw_dest = " ".join(candidate_words)
            destination = raw_dest.title() if raw_dest.islower() else raw_dest
            break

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
    origin_prefix_match = re.search(
        r"^\s*from\s+([a-zA-Z\u00C0-\u024F][a-zA-Z\u00C0-\u024F'\u2019-]*(?:\s+[a-zA-Z\u00C0-\u024F][a-zA-Z\u00C0-\u024F'\u2019-]*){0,2})\s*:",
        msg,
        flags=re.IGNORECASE,
    )
    origin_match = origin_prefix_match or re.search(
        r"\bfrom\s+([a-zA-Z\u00C0-\u024F][a-zA-Z\u00C0-\u024F'\u2019-]*(?:\s+[a-zA-Z\u00C0-\u024F][a-zA-Z\u00C0-\u024F'\u2019-]*){0,2})\s+to\b",
        msg,
        flags=re.IGNORECASE,
    )
    if origin_match:
        raw_origin = origin_match.group(1).strip()
        if raw_origin and raw_origin.lower() not in _NON_CITY_WORDS and not any(ch.isdigit() for ch in raw_origin):
            origin = raw_origin.title() if raw_origin.islower() else raw_origin

    preferences: list[str] = []
    special_notes: str | None = None
    if "—" in msg:
        right_side = msg.split("—", 1)[1].strip()
        if right_side:
            special_notes = right_side
            for part in re.split(r"[,&;]+", right_side):
                cleaned = part.strip()
                if cleaned:
                    preferences.append(cleaned)
    else:
        for kw in (
            "sunrise", "sunset", "sunshine", "sunny", "old town",
            "local food", "street food", "views", "view", "food",
            "cafés", "cafes", "café", "cafe", "restaurants", "restaurant",
            "museums", "museum", "beach", "coastal", "hiking", "nature",
            "nightlife", "shopping", "art", "history", "photography",
        ):
            if re.search(rf"\b{re.escape(kw)}\b", msg_l) and kw not in preferences:
                preferences.append(kw)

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

    outbound_transit_hint: str | None = None
    return_transit_hint: str | None = None
    flight_code_match = re.search(r"\b([A-Z]{2}\s?\d{2,4})\b", msg)
    time_matches = re.findall(r"\b\d{1,2}:\d{2}(?:\s*\+\s*\d)?\b", msg)
    if flight_code_match or time_matches:
        parts = []
        if flight_code_match:
            parts.append(flight_code_match.group(1).replace(" ", ""))
        if time_matches:
            parts.append(" -> ".join(t.replace(" ", "") for t in time_matches[:2]))
        extracted_hint = " ".join(parts).strip()
        if extracted_hint:
            if re.search(r"\b(?:return|returning|back)\b", msg_l) and not re.search(
                r"\b(?:outbound|depart|leaving|going)\b",
                msg_l,
            ):
                return_transit_hint = extracted_hint
            else:
                outbound_transit_hint = extracted_hint

    return ChatTurnAnalysis(
        intent="plan_trip",
        origin=origin,
        destination=destination,
        start_date=start_date,
        end_date=end_date,
        duration_days=duration_days,
        travelers=travelers,
        budget=budget,
        preferences=preferences,
        pace=pace,
        hotel_level=hotel_level,
        special_notes=special_notes,
        return_to_origin=return_to_origin,
        intercity_transport=intercity_transport,
        outbound_transit_hint=outbound_transit_hint,
        return_transit_hint=return_transit_hint,
        user_declined_optional_preferences=declined,
    )


def analyze_chat_turn(
    user_message: str,
    current_slots: TripSlots,
    history: list[ChatMessageItem],
    current_itinerary: Itinerary | None,
    asked_optional_preferences: bool,
    tracker: AgentRunTracker | None = None,
    language: str = "en",
) -> ChatTurnAnalysis:
    """Use Gemini structured output to extract trip requirements, dates, and user intent."""
    llm = _build_chat_llm()
    lang_code = resolve_language(language)
    lang_name = get_language_name(lang_code)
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
        f"The user may write in English, Polish, Spanish, Portuguese, German, French, or Japanese.\n"
        f"- ALWAYS normalize extracted `origin`, `destination`, and `destinations[].city` to standard English/international city names (e.g., 'Warszawa' / 'ワルシャワ' -> 'Warsaw', 'Monachium' -> 'Munich', 'Wiedeń' -> 'Vienna') so weather/map/route tools work reliably.\n"
        f"- For `question` intent, write `direct_reply` in {lang_name} ({lang_code}).\n"
        f"Today's date is {today.isoformat()} ({today.strftime('%A')}).\n\n"
        "RULES:\n"
        "1. Extract ONLY fields stated or clearly implied by the user's latest message.\n"
        "   Leave unmentioned fields as null / empty list so previously collected slots are preserved.\n"
        "   NEVER guess or default travelers (do not assume 1 or 2) or budget (do not output 0) if the user did not state them; leave them null.\n"
        "2. Resolve relative dates accurately using today's date:\n"
        "   - Example: if today is Sunday 2026-11-22, 'tomorrow' = 2026-11-23, 'next Friday to Sunday' = 2026-11-27 to 2026-11-29.\n"
        "   - If the user says '3 days starting Dec 5', set start_date='2026-12-05', end_date='2026-12-07', duration_days=3.\n"
        "   - If the user ONLY says '3 days' with NO start/end date, set duration_days=3 and leave start_date=null, end_date=null.\n"
        "3. Capture special wishes such as sunrise/sunset views, chasing sunshine/sunny weather, landmarks, restaurants, cuisines, and food interests inside `preferences` and/or `special_notes`.\n"
        "4. If the assistant previously asked for optional preferences (`asked_optional_preferences=True`) and the user says "
        "'no', 'none', 'nothing specific', 'surprise me', or 'go ahead', set `user_declined_optional_preferences=True`.\n"
        "5. Intent routing when an itinerary ALREADY exists:\n"
        "   - If user wants to tweak a day/spot/meal/pace -> intent='edit_itinerary', set `edit_scope` (e.g. 'day_2') and `edit_instruction`.\n"
        "   - If user wants a completely different city or brand new trip -> intent='new_trip'.\n"
        "   - If user asks a question about the current itinerary -> intent='question' and write a helpful `direct_reply`.\n"
        "   - If NO itinerary exists yet -> intent='plan_trip'.\n"
        "   - Support worldwide single-city, 2-city round-trip (e.g. 'from Warsaw to Miami and back'), and multi-city routes (e.g. 'from Warsaw to Miami and LA'). Extract `origin`, ordered `destinations` (with optional `days` per city if stated), `return_to_origin`, and `intercity_transport` ('flight', 'train', 'car', or 'vessel').\n"
        "   - If the user states explicit flight/train codes or departure/arrival times (e.g. 'CA998 19:00 to 01:00+1'), capture them in `outbound_transit_hint` or `return_transit_hint`.\n"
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