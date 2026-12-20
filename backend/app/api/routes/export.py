from urllib.parse import quote

from fastapi import APIRouter, Header, HTTPException, Query
from fastapi.responses import PlainTextResponse, Response

from app.core.i18n import resolve_language
from app.services.export_service import (
    itinerary_to_ics,
    itinerary_to_markdown,
    itinerary_to_pdf_bytes,
)
from app.services.storage_service import get_itinerary_by_trip_id


router = APIRouter(prefix="/export", tags=["export"])


def _build_inline_filename_header(filename: str) -> dict[str, str]:
    """Generate response headers compatible with UTF-8 filenames."""
    return {
        "Content-Disposition": f"inline; filename*=UTF-8''{quote(filename)}",
    }


def _build_attachment_filename_header(filename: str) -> dict[str, str]:
    return {
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}",
    }


@router.get("/{trip_id}/markdown", response_class=PlainTextResponse)
def export_trip_markdown(
    trip_id: str,
    lang: str | None = Query(default=None, description="Language code: en, pl, es, pt, de, fr, ja"),
    accept_language: str | None = Header(default=None, alias="Accept-Language"),
) -> PlainTextResponse:
    """Export saved itinerary as localized Markdown text."""
    trip_detail = get_itinerary_by_trip_id(trip_id)
    if trip_detail is None:
        raise HTTPException(status_code=404, detail="Trip not found.")

    resolved_lang = resolve_language(
        lang or trip_detail.itinerary.language,
        accept_language,
    )
    markdown = itinerary_to_markdown(trip_detail, lang=resolved_lang)
    return PlainTextResponse(
        content=markdown,
        media_type="text/markdown; charset=utf-8",
        headers=_build_inline_filename_header(f"{trip_id}.md"),
    )


@router.get("/{trip_id}/pdf", response_class=Response)
def export_trip_pdf(
    trip_id: str,
    lang: str | None = Query(default=None, description="Language code: en, pl, es, pt, de, fr, ja"),
    accept_language: str | None = Header(default=None, alias="Accept-Language"),
) -> Response:
    """Export saved itinerary as localized PDF (supports Latin diacritics & Japanese CID font)."""
    trip_detail = get_itinerary_by_trip_id(trip_id)
    if trip_detail is None:
        raise HTTPException(status_code=404, detail="Trip not found.")

    resolved_lang = resolve_language(
        lang or trip_detail.itinerary.language,
        accept_language,
    )
    try:
        pdf_bytes = itinerary_to_pdf_bytes(trip_detail, lang=resolved_lang)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers=_build_inline_filename_header(f"{trip_id}.pdf"),
    )


@router.get("/{trip_id}/ics", response_class=Response)
def export_trip_ics(
    trip_id: str,
    lang: str | None = Query(default=None, description="Language code: en, pl, es, pt, de, fr, ja"),
    accept_language: str | None = Header(default=None, alias="Accept-Language"),
) -> Response:
    """Export saved itinerary as a localized RFC 5545 .ics calendar file."""
    trip_detail = get_itinerary_by_trip_id(trip_id)
    if trip_detail is None:
        raise HTTPException(status_code=404, detail="Trip not found.")

    resolved_lang = resolve_language(
        lang or trip_detail.itinerary.language,
        accept_language,
    )
    ics_content = itinerary_to_ics(trip_detail, lang=resolved_lang)
    return Response(
        content=ics_content.encode("utf-8"),
        media_type="text/calendar; charset=utf-8",
        headers=_build_attachment_filename_header(f"{trip_id}.ics"),
    )