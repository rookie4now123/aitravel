from __future__ import annotations

import json

from langchain_core.tools import tool

from app.services.weather_service import get_weather_forecast


@tool
def fetch_weather_forecast(city: str) -> str:
    """Fetch real-time 7-day weather forecast and conditions for a given city."""
    try:
        forecast = get_weather_forecast(city)
        days = forecast.get("days", [])
        payload = {
            "city": forecast.get("city", city),
            "province": forecast.get("province"),
            "temperature_unit": "Celsius",
            "forecast_window": (
                f"{days[0].get('date')} to {days[-1].get('date')}" if days else "unavailable"
            ),
            "note": (
                "If any trip dates fall outside the 7-day forecast window, "
                "use these current conditions plus typical seasonal weather for the city."
            ),
            "days": days,
        }
        return json.dumps(payload, ensure_ascii=False)
    except Exception as exc:
        return json.dumps(
            {
                "city": city,
                "error": f"Weather forecast unavailable: {exc}",
            },
            ensure_ascii=False,
        )