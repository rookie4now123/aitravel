from __future__ import annotations

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel, Field

from app.core.i18n import resolve_language
from app.services.weather_service import get_weather_forecast


class WeatherForecastDay(BaseModel):
    """Weather forecast for a single day."""

    date: str | None = Field(default=None, description="Date")
    week: str | None = Field(default=None, description="Week index")
    weather_code: int | None = Field(default=None, description="Standard WMO weather code for UI icons/i18n")
    day_weather: str | None = Field(default=None, description="Daytime weather")
    night_weather: str | None = Field(default=None, description="Nighttime weather")
    day_temp: str | None = Field(default=None, description="Daytime temperature")
    night_temp: str | None = Field(default=None, description="Nighttime temperature")
    day_wind: str | None = Field(default=None, description="Daytime wind direction")
    night_wind: str | None = Field(default=None, description="Nighttime wind direction")


class WeatherForecastResponse(BaseModel):
    """Weather forecast API response."""

    city: str = Field(..., description="City name")
    province: str | None = Field(default=None, description="Province")
    adcode: str | None = Field(default=None, description="Administrative division code")
    report_time: str | None = Field(default=None, description="Forecast release time")
    days: list[WeatherForecastDay] = Field(default_factory=list, description="Future weather")


router = APIRouter(prefix="/weather", tags=["weather"])


@router.get("/forecast", response_model=WeatherForecastResponse)
def get_forecast(
    city: str = Query(..., description="Destination city"),
    lang: str | None = Query(default=None, description="Language code: en, pl, es, pt, de, fr, ja"),
    accept_language: str | None = Header(default=None, alias="Accept-Language"),
) -> WeatherForecastResponse:
    """Return weather forecast localized into the requested language."""
    resolved_lang = resolve_language(lang, accept_language)
    try:
        payload = get_weather_forecast(city, lang=resolved_lang)
        return WeatherForecastResponse(**payload)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc