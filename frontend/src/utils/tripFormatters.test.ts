import { describe, expect, it } from 'vitest'
import { applySseProgressEvent } from '../components/plan/SseProgressPanel'
import type { SseStepItem } from '../components/plan/SseProgressPanel'
import type { Itinerary, WeatherForecastResponse } from '../types'
import {
  computeDayBudgets,
  extractTrustSignals,
  findDayWeather,
  formatWeatherDate,
} from './tripFormatters'

describe('tripFormatters', () => {
  it('formats weather dates with weekday mapping', () => {
    expect(formatWeatherDate('2026-12-10', '4')).toBe('12-10 · Thu')
    expect(formatWeatherDate(null, '1')).toBe('TBA · Mon')
  })

  it('matches day weather by city and exact date with fallback', () => {
    const weatherMap: Record<string, WeatherForecastResponse> = {
      Miami: {
        city: 'Miami',
        days: [
          {
            date: '2026-12-10',
            day_temp: '26',
            night_temp: '20',
            day_weather: 'Sunny',
          },
          {
            date: '2026-12-11',
            day_temp: '25',
            night_temp: '19',
            day_weather: 'Breezy',
          },
        ],
      },
    }
    expect(findDayWeather(weatherMap, 'miami', '2026-12-11')?.day_weather).toBe(
      'Breezy',
    )
    expect(findDayWeather(weatherMap, 'Miami', '2026-12-99')?.day_weather).toBe(
      'Sunny',
    )
    expect(findDayWeather(weatherMap, 'Tokyo', '2026-12-10')).toBeNull()
  })

  it('computes per-day budgets including intercity departure leg costs', () => {
    const itinerary: Itinerary = {
      trip_id: 'trip_1',
      destination: 'Miami',
      destinations: ['Miami'],
      summary: 'Test',
      intercity_legs: [
        {
          from_city: 'Warsaw',
          to_city: 'Miami',
          mode: 'flight',
          departure_day: 1,
          estimated_cost: 600,
        },
      ],
      days: [
        {
          day_index: 1,
          city: 'Miami',
          spots: [{ name: 'Beach', estimated_cost: 20 }],
          meals: [{ name: 'Cafe', meal_type: 'lunch', estimated_cost: 30 }],
          hotel: { name: 'Inn', estimated_cost: 150 },
          transport: [{ mode: 'taxi', estimated_cost: 25 }],
          notes: [],
        },
      ],
      estimated_budget: 825,
      budget_breakdown: {
        transport: 625,
        hotel: 150,
        meals: 30,
        tickets: 20,
        other: 0,
        total: 825,
      },
      tips: [],
      packing_tips: [],
      source_notes: [
        'fetch_weather_forecast',
        'plan_intercity_route',
        '[Agent Critic] Passed all checks',
      ],
    }

    const rows = computeDayBudgets(itinerary)
    expect(rows).toHaveLength(1)
    expect(rows[0].transport).toBe(625)
    expect(rows[0].total).toBe(825)

    const trust = extractTrustSignals(itinerary, null)
    expect(trust.badges).toContain('🌦 Weather-Adapted')
    expect(trust.badges).toContain('🛫 Inter-City Route Verified')
    expect(trust.criticText).toBe('Passed all checks')
  })
})

describe('applySseProgressEvent', () => {
  it('pairs tool_start and tool_end events cleanly', () => {
    let steps: SseStepItem[] = []
    steps = applySseProgressEvent(steps, {
      stage: 'tool_start',
      tool: 'search_places',
      message: 'Searching Miami venues...',
    })
    expect(steps).toHaveLength(1)
    expect(steps[0].status).toBe('running')

    steps = applySseProgressEvent(steps, {
      stage: 'tool_end',
      tool: 'search_places',
      message: 'Found 8 venues',
      ok: true,
      duration_ms: 420,
    })
    expect(steps).toHaveLength(1)
    expect(steps[0].status).toBe('done')
    expect(steps[0].durationMs).toBe(420)
  })
})
