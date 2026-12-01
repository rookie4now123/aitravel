import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { WeatherForecastResponse } from "../../types";
import { formatWeatherDate } from "../../utils/tripFormatters";

type Props = {
  weatherCities: string[];
  weatherByCity: Record<string, WeatherForecastResponse>;
  selectedWeatherCity: string;
  weatherLoading: boolean;
  weatherError: string;
  onSelectCity: (city: string) => void;
};

export default function WeatherForecastCard({
  weatherCities,
  weatherByCity,
  selectedWeatherCity,
  weatherLoading,
  weatherError,
  onSelectCity,
}: Props) {
  const activeWeather = selectedWeatherCity
    ? weatherByCity[selectedWeatherCity]
    : undefined;

  return (
    <Card id="sec-weather">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span>🌦️ Weather Forecast</span>
          {weatherCities.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {weatherCities.map((city) => (
                <Button
                  key={city}
                  type="button"
                  size="sm"
                  variant={selectedWeatherCity === city ? "default" : "outline"}
                  onClick={() => onSelectCity(city)}
                >
                  {city}
                </Button>
              ))}
            </div>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {weatherLoading ? (
          <div className="text-center py-4 text-sm text-slate-500">
            Loading weather forecasts...
          </div>
        ) : weatherError && !activeWeather ? (
          <div className="text-center py-4 text-sm text-red-600">
            {weatherError}
          </div>
        ) : activeWeather ? (
          <div className="space-y-3">
            <div className="text-xs text-slate-500">
              Showing live forecast for <strong>{activeWeather.city}</strong>
              {activeWeather.province ? `, ${activeWeather.province}` : ""}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
              {activeWeather.days.map((day, i) => (
                <div
                  key={`${day.date}-${i}`}
                  className="p-2.5 border rounded-xl text-center bg-white"
                >
                  <div className="font-semibold text-xs">
                    {formatWeatherDate(day.date, day.week)}
                  </div>
                  <div className="text-sm font-bold text-blue-700 my-1">
                    {day.day_temp || "-"}° / {day.night_temp || "-"}°
                  </div>
                  <div className="text-[11px] text-slate-600">
                    Day: {day.day_weather || "-"}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Night: {day.night_weather || "-"}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="text-center py-4 text-sm text-slate-500">
            No weather data available for{" "}
            {selectedWeatherCity || "this destination"}.
          </div>
        )}
      </CardContent>
    </Card>
  );
}
