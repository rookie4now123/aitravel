from __future__ import annotations

from io import BytesIO
import ipaddress
from pathlib import Path
import socket
from urllib.parse import urlparse
from xml.sax.saxutils import escape

import httpx

from app.core.i18n import contains_cjk, get_export_labels, resolve_language
from app.schemas.trip import Itinerary, TravelLeg, TripDetailResponse


TECHNICAL_EXPORT_PHRASES = (
    "llm",
    "rag",
    "langchain",
    "sqlite",
    "trip_service",
    "source code",
    "rule-based",
    "fallback",
)


def _safe_text(value: object) -> str:
    """Escape special XML characters in ReportLab Paragraph text."""
    return escape(str(value or ""))


def _format_leg_schedule_suffix(leg: TravelLeg) -> str:
    """Format carrier, flight numbers, hubs, times, stops, duration, and fare into a compact detail string."""
    parts: list[str] = [leg.mode]
    codes = " / ".join(code for code in leg.flight_numbers if code) or (leg.service_number or "")
    if leg.carrier and codes:
        if leg.carrier.strip().lower() == codes.strip().lower():
            parts.append(codes)
        else:
            parts.append(f"{leg.carrier} ({codes})")
    elif codes:
        parts.append(codes)
    elif leg.carrier:
        parts.append(leg.carrier)

    if leg.departure_hub and leg.arrival_hub:
        parts.append(f"[{leg.departure_hub}->{leg.arrival_hub}]")

    if leg.departure_time and leg.arrival_time:
        offset = f" (+{leg.arrival_day_offset})" if leg.arrival_day_offset > 0 else ""
        parts.append(f"{leg.departure_time}-{leg.arrival_time}{offset}")

    if leg.stops is not None:
        if leg.stops == 0:
            parts.append("Direct")
        elif leg.stops == 1:
            parts.append("1 stop")
        else:
            parts.append(f"{leg.stops} stops")

    if leg.estimated_duration_hours:
        parts.append(f"~{leg.estimated_duration_hours}h")

    if leg.is_estimated and not leg.service_number and not leg.flight_numbers:
        parts.append("estimated window")

    return f"({' · '.join(parts)}, ${leg.estimated_cost:.2f})"


def _clean_export_tips(tips: list[str]) -> list[str]:
    cleaned_tips: list[str] = []
    for tip in tips:
        normalized_tip = tip.strip()
        if not normalized_tip:
            continue
        tip_lower = normalized_tip.lower()
        if any(phrase in tip_lower for phrase in TECHNICAL_EXPORT_PHRASES):
            continue
        if normalized_tip not in cleaned_tips:
            cleaned_tips.append(normalized_tip)
    return cleaned_tips


def _public_source_notes(source_notes: list[str]) -> list[str]:
    public_notes: list[str] = []
    for note in source_notes:
        normalized_note = note.strip()
        if not normalized_note:
            continue
        note_lower = normalized_note.lower()
        if any(phrase in note_lower for phrase in TECHNICAL_EXPORT_PHRASES):
            continue
        if normalized_note.startswith("[Source:"):
            public_notes.append(normalized_note)
    return public_notes


def _render_budget_lines(itinerary: Itinerary, labels: dict[str, str]) -> list[str]:
    budget = itinerary.budget_breakdown
    return [
        f"- {labels['transportation']}: {budget.transport:.2f} USD",
        f"- {labels['accommodation']}: {budget.hotel:.2f} USD",
        f"- {labels['meals']}: {budget.meals:.2f} USD",
        f"- {labels['tickets']}: {budget.tickets:.2f} USD",
        f"- {labels['other']}: {budget.other:.2f} USD",
        f"- {labels['total']}: {budget.total:.2f} USD",
    ]


def itinerary_to_markdown(trip_detail: TripDetailResponse, lang: str | None = None) -> str:
    """Render itinerary to localized Markdown."""
    itinerary = trip_detail.itinerary
    resolved_lang = resolve_language(lang or itinerary.language)
    labels = get_export_labels(resolved_lang)

    lines: list[str] = [
        f"# {itinerary.destination} {labels['itinerary_suffix']}",
        "",
        f"- {labels['trip_id']}: {trip_detail.trip_id}",
        f"- {labels['destination']}: {itinerary.destination}",
        *([f"- {labels['origin']}: {itinerary.origin}"] if itinerary.origin else []),
        f"- {labels['budget']}: {itinerary.estimated_budget:.2f} USD",
        "",
        f"## {labels['trip_overview']}",
        itinerary.summary,
    ]

    if itinerary.intercity_legs:
        lines.extend(["", f"## {labels['intercity_legs']}"])
        for leg in itinerary.intercity_legs:
            day_tag = labels["day_label"].format(n=leg.departure_day) if leg.departure_day else ""
            date_tag = f" ({leg.departure_date.isoformat()})" if leg.departure_date else ""
            suffix = _format_leg_schedule_suffix(leg)
            lines.append(
                f"- {day_tag}{date_tag}: {leg.from_city} → {leg.to_city} {suffix}"
            )
            if leg.notes:
                lines.append(f"  - {leg.notes}")
            if leg.booking_url:
                lines.append(f"  - {leg.booking_url}")

    lines.extend(["", f"## {labels['daily_schedule']}"])

    for day in itinerary.days:
        day_heading = labels["day_label"].format(n=day.day_index)
        city_tag = f" ({day.city})" if day.city else ""
        lines.extend(
            [
                "",
                f"### {day_heading}{city_tag} {day.theme or ''}".rstrip(),
                f"- {labels['date']}: {day.date.isoformat()}" if day.date else f"- {labels['date']}: {labels['tba']}",
            ]
        )

        for spot in day.spots:
            lines.extend(
                [
                    f"- {labels['main_attraction']}: {spot.name}",
                    f"  - {labels['time']}: {spot.start_time or labels['tba']} - {spot.end_time or labels['tba']}",
                    f"  - {labels['description']}: {spot.description or labels['none']}",
                ]
            )

        for meal in day.meals:
            lines.extend(
                [
                    f"- {labels['meal']}: {meal.name} ({meal.meal_type})",
                    f"  - {labels['notes']}: {meal.notes or labels['none']}",
                ]
            )

        if day.hotel is not None:
            lines.append(
                f"- {labels['accommodation']}: {day.hotel.name} ({day.hotel.level or labels['level_unspecified']})"
            )

        for tr in day.transport:
            route_parts = [p for p in (tr.from_place, tr.to_place) if p]
            route_desc = f" ({' -> '.join(route_parts)})" if route_parts else ""
            duration_desc = f", {tr.duration}" if tr.duration else ""
            lines.append(f"- {labels['transport_local']}: {tr.mode}{route_desc}{duration_desc}")

        for note in day.notes:
            lines.append(f"- {labels['note']}: {note}")

    lines.extend(["", f"## {labels['budget_breakdown']}", *_render_budget_lines(itinerary, labels)])

    export_tips = _clean_export_tips(itinerary.tips)
    if export_tips:
        lines.extend(["", f"## {labels['travel_tips']}"])
        lines.extend(f"- {tip}" for tip in export_tips)

    packing_tips = _clean_export_tips(itinerary.packing_tips)
    if packing_tips:
        lines.extend(["", f"## {labels['packing_tips']}"])
        lines.extend(f"- {tip}" for tip in packing_tips)

    public_notes = _public_source_notes(itinerary.source_notes)
    if public_notes:
        lines.extend(["", f"## {labels['references']}"])
        lines.extend(f"- {note}" for note in public_notes)

    return "\n".join(lines).strip() + "\n"


def _register_pdf_font(lang: str, sample_text: str) -> tuple[str, bool]:
    """
    Register the right font for the target script:
    - Japanese / CJK -> ReportLab built-in UnicodeCIDFont('HeiseiKakuGo-W5') + wordWrap='CJK'
    - Latin (EN/PL/ES/PT/DE/FR) -> Unicode TrueType font (DejaVuSans/LiberationSans/Arial) + standard wrap
    Returns (font_name, use_cjk_wrap).
    """
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    from reportlab.pdfbase.ttfonts import TTFont

    if lang == "ja" or contains_cjk(sample_text):
        ja_font = "HeiseiKakuGo-W5"
        try:
            pdfmetrics.getFont(ja_font)
        except KeyError:
            pdfmetrics.registerFont(UnicodeCIDFont(ja_font))
        return ja_font, True

    latin_font = "TripUnicodeSans"
    try:
        pdfmetrics.getFont(latin_font)
        return latin_font, False
    except KeyError:
        pass

    candidate_paths = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "C:/Windows/Fonts/segoeui.ttf",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/Library/Fonts/Arial.ttf",
    ]

    for raw_path in candidate_paths:
        font_path = Path(raw_path)
        if font_path.exists():
            try:
                pdfmetrics.registerFont(TTFont(latin_font, str(font_path)))
                return latin_font, False
            except Exception:
                continue

    return "Helvetica", False


def _draw_pdf_footer(
    canvas,
    doc,
    trip_detail: TripDetailResponse,
    font_name: str,
    page_template: str,
) -> None:
    from reportlab.lib import colors
    from reportlab.lib.units import mm

    page_width, _ = doc.pagesize
    footer_y = 10 * mm
    line_y = 14 * mm

    canvas.saveState()
    canvas.setStrokeColor(colors.HexColor("#cbd2d9"))
    canvas.setLineWidth(0.5)
    canvas.line(doc.leftMargin, line_y, page_width - doc.rightMargin, line_y)

    canvas.setFont(font_name, 9)
    canvas.setFillColor(colors.HexColor("#52606d"))
    canvas.drawString(doc.leftMargin, footer_y, f"Trip Planner | {trip_detail.trip_id}")
    canvas.drawRightString(
        page_width - doc.rightMargin,
        footer_y,
        page_template.format(n=canvas.getPageNumber()),
    )
    canvas.restoreState()


def _is_safe_public_http_url(url: str) -> bool:
    try:
        parsed = urlparse(url.strip())
    except ValueError:
        return False

    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False

    try:
        addr_infos = socket.getaddrinfo(
            parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80)
        )
    except socket.gaierror:
        return False

    if not addr_infos:
        return False

    for info in addr_infos:
        try:
            ip_obj = ipaddress.ip_address(info[4][0])
        except ValueError:
            return False
        if not ip_obj.is_global:
            return False
    return True


def _load_pdf_image(image_url: str, max_width: float, max_height: float):
    """Safely download a spot image (validating redirects against SSRF) and convert to ReportLab Image."""
    from urllib.parse import urljoin
    from reportlab.platypus import Image

    if not image_url or not _is_safe_public_http_url(image_url):
        return None

    current_url = image_url.strip()
    try:
        with httpx.Client(timeout=4.0, follow_redirects=False) as client:
            response = None
            for _ in range(4):
                response = client.get(
                    current_url,
                    headers={"User-Agent": "TripPlannerDemo/1.0"},
                )
                if response.status_code in (301, 302, 303, 307, 308):
                    next_loc = response.headers.get("location")
                    if not next_loc:
                        return None
                    next_url = urljoin(current_url, next_loc)
                    if not _is_safe_public_http_url(next_url):
                        return None
                    current_url = next_url
                    continue
                break
            if response is None:
                return None
            response.raise_for_status()
            content_type = response.headers.get("content-type", "").lower()
            if not content_type.startswith("image/"):
                return None
            if len(response.content) > 2_000_000:
                return None
            image_bytes = response.content[:2_000_000]
    except Exception:
        return None

    try:
        image = Image(BytesIO(image_bytes))
        image._restrictSize(max_width, max_height)
        return image
    except Exception:
        return None


def itinerary_to_pdf_bytes(trip_detail: TripDetailResponse, lang: str | None = None) -> bytes:
    """Render the complete itinerary into styled, multi-language PDF bytes."""
    try:
        from reportlab.lib import colors
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
        from reportlab.lib.units import mm
        from reportlab.platypus import (
            Paragraph,
            SimpleDocTemplate,
            Spacer,
            Table,
            TableStyle,
        )
    except ImportError as exc:
        raise RuntimeError(
            "PDF export depends on reportlab, please install it first: pip install reportlab"
        ) from exc

    itinerary = trip_detail.itinerary
    resolved_lang = resolve_language(lang or itinerary.language)
    labels = get_export_labels(resolved_lang)

    sample_text = " ".join(
        [
            itinerary.destination,
            itinerary.origin or "",
            itinerary.summary,
            *(d.theme or "" for d in itinerary.days),
            *(s.name for d in itinerary.days for s in d.spots),
            *(m.name for d in itinerary.days for m in d.meals),
        ]
    )
    font_name, use_cjk_wrap = _register_pdf_font(resolved_lang, sample_text)
    wrap_kwargs = {"wordWrap": "CJK"} if use_cjk_wrap else {}

    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=14 * mm,
        bottomMargin=16 * mm,
        title=f"{trip_detail.trip_id}.pdf",
    )

    base_styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "TripTitle",
        parent=base_styles["Title"],
        fontName=font_name,
        fontSize=20,
        leading=26,
        textColor=colors.HexColor("#16324f"),
        spaceAfter=8,
        **wrap_kwargs,
    )
    subtitle_style = ParagraphStyle(
        "TripSubtitle",
        parent=base_styles["BodyText"],
        fontName=font_name,
        fontSize=10.5,
        leading=14,
        textColor=colors.HexColor("#4b5d73"),
        spaceAfter=10,
        **wrap_kwargs,
    )
    section_style = ParagraphStyle(
        "TripSection",
        parent=base_styles["Heading2"],
        fontName=font_name,
        fontSize=13.5,
        leading=19,
        textColor=colors.HexColor("#0f4c5c"),
        spaceBefore=10,
        spaceAfter=6,
        **wrap_kwargs,
    )
    day_style = ParagraphStyle(
        "TripDay",
        parent=base_styles["Heading3"],
        fontName=font_name,
        fontSize=12,
        leading=17,
        textColor=colors.HexColor("#1b4332"),
        spaceBefore=6,
        spaceAfter=4,
        **wrap_kwargs,
    )
    body_style = ParagraphStyle(
        "TripBody",
        parent=base_styles["BodyText"],
        fontName=font_name,
        fontSize=10.5,
        leading=15,
        textColor=colors.HexColor("#222222"),
        spaceAfter=4,
        **wrap_kwargs,
    )
    note_style = ParagraphStyle(
        "TripNote",
        parent=body_style,
        leftIndent=8,
        bulletIndent=0,
        spaceAfter=3,
        **wrap_kwargs,
    )

    route_line = (
        f"{_safe_text(itinerary.origin)} → {_safe_text(itinerary.destination)}"
        if itinerary.origin
        else _safe_text(itinerary.destination)
    )

    story = [
        Paragraph(
            f"{_safe_text(itinerary.destination)} — {_safe_text(labels['itinerary_suffix'])}",
            title_style,
        ),
        Paragraph(
            f"{_safe_text(labels['trip_id'])}: {_safe_text(trip_detail.trip_id)}<br/>"
            f"{_safe_text(labels['route'])}: {route_line}<br/>"
            f"{_safe_text(labels['budget'])}: {itinerary.estimated_budget:.2f} USD",
            subtitle_style,
        ),
    ]

    meta_table = Table(
        [
            [labels["trip_duration"], f"{len(itinerary.days)} {labels['days_unit']}"],
            [
                labels["created_at"],
                trip_detail.created_at.isoformat() if trip_detail.created_at else labels["not_recorded"],
            ],
            [
                labels["updated_at"],
                trip_detail.updated_at.isoformat() if trip_detail.updated_at else labels["not_recorded"],
            ],
        ],
        colWidths=[36 * mm, 116 * mm],
    )
    meta_table.setStyle(
        TableStyle(
            [
                ("FONTNAME", (0, 0), (-1, -1), font_name),
                ("FONTSIZE", (0, 0), (-1, -1), 9.5),
                ("TEXTCOLOR", (0, 0), (-1, -1), colors.HexColor("#243b53")),
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#eaf4f4")),
                ("BACKGROUND", (1, 0), (1, -1), colors.HexColor("#f8fbff")),
                ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cdd7e1")),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.extend([meta_table, Spacer(1, 8)])

    story.append(Paragraph(_safe_text(labels["trip_overview"]), section_style))
    story.append(Paragraph(_safe_text(itinerary.summary), body_style))

    if itinerary.intercity_legs:
        story.append(Paragraph(_safe_text(labels["intercity_legs"]), section_style))
        for leg in itinerary.intercity_legs:
            day_tag = (
                f"{labels['day_label'].format(n=leg.departure_day)} · "
                if leg.departure_day
                else ""
            )
            date_part = f" ({leg.departure_date.isoformat()})" if leg.departure_date else ""
            suffix = _format_leg_schedule_suffix(leg)
            story.append(
                Paragraph(
                    f"- {_safe_text(day_tag)}{_safe_text(leg.from_city)} → {_safe_text(leg.to_city)}{_safe_text(date_part)} {_safe_text(suffix)}",
                    body_style,
                )
            )
            if leg.notes:
                story.append(Paragraph(_safe_text(leg.notes), note_style))

    story.append(Paragraph(_safe_text(labels["daily_schedule"]), section_style))
    for day in itinerary.days:
        day_title = labels["day_label"].format(n=day.day_index)
        if day.city:
            day_title += f" ({day.city})"
        if day.theme:
            day_title += f" · {day.theme}"
        story.append(Paragraph(_safe_text(day_title), day_style))

        if day.date:
            story.append(
                Paragraph(
                    f"{_safe_text(labels['date'])}: {day.date.isoformat()}",
                    body_style,
                )
            )

        for spot in day.spots:
            story.append(
                Paragraph(
                    f"{_safe_text(labels['main_attraction'])}: {_safe_text(spot.name)}",
                    body_style,
                )
            )
            image_url = getattr(spot, "image_url", None)
            spot_image = _load_pdf_image(image_url or "", max_width=72 * mm, max_height=42 * mm)
            if spot_image is not None:
                story.extend([spot_image, Spacer(1, 4)])
            story.append(
                Paragraph(
                    f"{_safe_text(labels['time'])}: "
                    f"{_safe_text(spot.start_time or labels['tba'])} - "
                    f"{_safe_text(spot.end_time or labels['tba'])}",
                    note_style,
                )
            )
            if spot.address or spot.location:
                story.append(
                    Paragraph(
                        f"{_safe_text(labels['address'])}: {_safe_text(spot.address or spot.location)}",
                        note_style,
                    )
                )
            story.append(
                Paragraph(
                    f"{_safe_text(labels['description'])}: {_safe_text(spot.description or labels['none'])}",
                    note_style,
                )
            )

        for meal in day.meals:
            story.append(
                Paragraph(
                    f"{_safe_text(labels['meal'])}: {_safe_text(meal.name)} ({_safe_text(meal.meal_type)})",
                    body_style,
                )
            )
            story.append(
                Paragraph(
                    f"{_safe_text(labels['notes'])}: {_safe_text(meal.notes or labels['none'])}",
                    note_style,
                )
            )

        if day.hotel is not None:
            story.append(
                Paragraph(
                    f"{_safe_text(labels['accommodation'])}: {_safe_text(day.hotel.name)} "
                    f"({_safe_text(day.hotel.level or labels['level_unspecified'])})",
                    body_style,
                )
            )

        for tr in day.transport:
            route_parts = [p for p in (tr.from_place, tr.to_place) if p]
            route_desc = f" ({' -> '.join(route_parts)})" if route_parts else ""
            duration_desc = f", {tr.duration}" if tr.duration else ""
            story.append(
                Paragraph(
                    f"{_safe_text(labels['transport_local'])}: {_safe_text(tr.mode)}{_safe_text(route_desc)}{_safe_text(duration_desc)}",
                    note_style,
                )
            )

        for note in day.notes:
            story.append(Paragraph(f"{_safe_text(labels['note'])}: {_safe_text(note)}", note_style))

        story.append(Spacer(1, 4))

    story.append(Paragraph(_safe_text(labels["budget_breakdown"]), section_style))
    budget = itinerary.budget_breakdown
    budget_table = Table(
        [
            [labels["item"], labels["amount_usd"]],
            [labels["transportation"], f"{budget.transport:.2f}"],
            [labels["accommodation"], f"{budget.hotel:.2f}"],
            [labels["meals"], f"{budget.meals:.2f}"],
            [labels["tickets"], f"{budget.tickets:.2f}"],
            [labels["other"], f"{budget.other:.2f}"],
            [labels["total"], f"{budget.total:.2f}"],
        ],
        colWidths=[54 * mm, 48 * mm],
    )
    budget_table.setStyle(
        TableStyle(
            [
                ("FONTNAME", (0, 0), (-1, -1), font_name),
                ("FONTSIZE", (0, 0), (-1, -1), 10),
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#d9edf7")),
                ("BACKGROUND", (0, 1), (-1, -2), colors.white),
                ("BACKGROUND", (0, -1), (-1, -1), colors.HexColor("#eef6f2")),
                ("TEXTCOLOR", (0, 0), (-1, -1), colors.HexColor("#1f2933")),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd2d9")),
                ("ALIGN", (1, 1), (1, -1), "RIGHT"),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.extend([budget_table, Spacer(1, 6)])

    export_tips = _clean_export_tips(itinerary.tips)
    if export_tips:
        story.append(Paragraph(_safe_text(labels["travel_tips"]), section_style))
        for tip in export_tips:
            story.append(Paragraph(f"- {_safe_text(tip)}", body_style))

    packing_tips = _clean_export_tips(itinerary.packing_tips)
    if packing_tips:
        story.append(Paragraph(_safe_text(labels["packing_tips"]), section_style))
        for tip in packing_tips:
            story.append(Paragraph(f"- {_safe_text(tip)}", body_style))

    public_notes = _public_source_notes(itinerary.source_notes)
    if public_notes:
        story.append(Paragraph(_safe_text(labels["references"]), section_style))
        for note in public_notes:
            story.append(Paragraph(f"- {_safe_text(note)}", body_style))

    def draw_footer(canvas, document) -> None:
        _draw_pdf_footer(canvas, document, trip_detail, font_name, labels["page"])

    doc.build(
        story,
        onFirstPage=draw_footer,
        onLaterPages=draw_footer,
    )
    return buffer.getvalue()