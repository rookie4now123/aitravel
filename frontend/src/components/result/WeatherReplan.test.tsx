// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type {
  Itinerary,
  WeatherConflictDay,
  WeatherForecastResponse,
  WeatherReplanResponse,
  WeatherSwapSuggestion,
} from '../../types'
import AiAdjustmentCard from './AiAdjustmentCard'
import WeatherForecastCard from './WeatherForecastCard'

const SAMPLE_WEATHER: Record<string, WeatherForecastResponse> = {
  Krakow: {
    city: 'Krakow',
    province: 'Lesser Poland',
    days: [
      {
        date: '2026-12-21',
        week: 'Monday',
        day_weather: 'Partly cloudy',
        day_temp: '6',
        night_temp: '1',
        precip_prob: 20,
      },
      {
        date: '2026-12-22',
        week: 'Tuesday',
        day_weather: 'Moderate rain',
        day_temp: '5',
        night_temp: '2',
        precip_prob: 80,
      },
    ],
  },
  Warsaw: {
    city: 'Warsaw',
    days: [
      {
        date: '2026-12-23',
        week: 'Wednesday',
        day_weather: 'Clear sky',
        day_temp: '4',
        night_temp: '-1',
        precip_prob: 10,
      },
    ],
  },
}

const SAMPLE_CONFLICTS: WeatherConflictDay[] = [
  {
    day_index: 2,
    date: '2026-12-22',
    city: 'Krakow',
    alert_type: 'rain',
    precip_prob: 80,
    temp_max: 5,
    temp_min: 2,
    summary: 'Moderate rain',
    affected_stops: [
      { stop_index: 0, name: 'Planty Park', reason: 'outdoor_park' },
      { stop_index: 1, name: 'Krakus Mound Viewpoint', reason: 'viewpoint' },
    ],
  },
]

const SAMPLE_SWAPS: WeatherSwapSuggestion[] = [
  {
    swap_id: 'swap_d2_s0',
    day_index: 2,
    stop_index: 0,
    original_stop_name: 'Planty Park',
    suggested_stop: {
      name: 'National Museum in Krakow',
      category: 'museum',
      address: 'al. 3 Maja 1, Krakow',
      latitude: 50.0604,
      longitude: 19.9235,
      estimated_duration_minutes: 90,
      description: 'Major indoor art and history collection.',
    },
    reason: 'Replaces outdoor park during moderate rain.',
    updated_transit_minutes: 12,
  },
  {
    swap_id: 'swap_d2_s1',
    day_index: 2,
    stop_index: 1,
    original_stop_name: 'Krakus Mound Viewpoint',
    suggested_stop: {
      name: 'MOCAK Contemporary Art Gallery',
      category: 'gallery',
      address: 'Lipowa 4, Krakow',
      latitude: 50.0472,
      longitude: 19.9613,
      estimated_duration_minutes: 90,
      description: 'Sheltered contemporary art gallery.',
    },
    reason: 'Replaces viewpoint during moderate rain.',
    updated_transit_minutes: 18,
  },
]

const SAMPLE_PREVIEW: WeatherReplanResponse = {
  trip_id: 'trip_krakow_1',
  day_index: 2,
  weather_summary: 'Moderate rain',
  alert_type: 'rain',
  swaps: SAMPLE_SWAPS,
}

const SAMPLE_ITINERARY: Itinerary = {
  trip_id: 'trip_krakow_1',
  destination: 'Krakow',
  destinations: ['Krakow'],
  summary: 'Two days in Krakow',
  intercity_legs: [],
  days: [
    {
      day_index: 1,
      date: '2026-12-21',
      city: 'Krakow',
      theme: 'Old Town',
      spots: [{ name: 'Wawel Cathedral', kind: 'sightseeing' }],
      meals: [],
      transport: [],
      notes: [],
    },
    {
      day_index: 2,
      date: '2026-12-22',
      city: 'Krakow',
      theme: 'Parks & Views',
      spots: [
        { name: 'Planty Park', kind: 'sightseeing' },
        { name: 'Krakus Mound Viewpoint', kind: 'sightseeing' },
      ],
      meals: [],
      transport: [],
      notes: [],
    },
  ],
  estimated_budget: 500,
  budget_breakdown: {
    transport: 50,
    hotel: 250,
    meals: 120,
    tickets: 80,
    other: 0,
    total: 500,
  },
  tips: [],
  packing_tips: [],
  source_notes: [],
}

afterEach(() => {
  cleanup()
})

describe('WeatherForecastCard conflict banners', () => {
  it('renders rain conflict banner only for flagged city days and triggers preview callback', () => {
    const requestedDays: number[] = []

    const { rerender } = render(
      <WeatherForecastCard
        weatherCities={['Krakow', 'Warsaw']}
        weatherByCity={SAMPLE_WEATHER}
        selectedWeatherCity="Krakow"
        weatherLoading={false}
        weatherError=""
        onSelectCity={() => {}}
        conflicts={SAMPLE_CONFLICTS}
        loadingSwapDayIndex={null}
        onPreviewWeatherSwaps={(dayIndex) => {
          requestedDays.push(dayIndex)
        }}
      />,
    )

    expect(screen.getByText(/💧 80%/)).toBeTruthy()
    expect(screen.getByText(/2 outdoor stops affected/)).toBeTruthy()

    fireEvent.click(
      screen.getByRole('button', { name: 'Preview Indoor Swaps' }),
    )
    expect(requestedDays).toEqual([2])

    rerender(
      <WeatherForecastCard
        weatherCities={['Krakow', 'Warsaw']}
        weatherByCity={SAMPLE_WEATHER}
        selectedWeatherCity="Warsaw"
        weatherLoading={false}
        weatherError=""
        onSelectCity={() => {}}
        conflicts={SAMPLE_CONFLICTS}
        loadingSwapDayIndex={null}
        onPreviewWeatherSwaps={(dayIndex) => {
          requestedDays.push(dayIndex)
        }}
      />,
    )

    expect(
      screen.queryByRole('button', { name: 'Preview Indoor Swaps' }),
    ).toBeNull()
  })
})

describe('AiAdjustmentCard weather swap diff preview', () => {
  it('excludes rejected swaps from applied payload and disables Apply when none remain selected', () => {
    const appliedPayloads: Array<{
      dayIndex: number
      swaps: WeatherSwapSuggestion[]
    }> = []
    let dismissedCount = 0

    render(
      <AiAdjustmentCard
        itinerary={SAMPLE_ITINERARY}
        activeUserId={null}
        guestMemories={[]}
        onUpdated={() => {}}
        weatherConflicts={SAMPLE_CONFLICTS}
        replanPreview={SAMPLE_PREVIEW}
        loadingSwapDayIndex={null}
        applyingSwaps={false}
        onPreviewWeatherSwaps={() => {}}
        onApplyWeatherSwaps={(dayIndex, acceptedSwaps) => {
          appliedPayloads.push({ dayIndex, swaps: acceptedSwaps })
        }}
        onDismissWeatherSwaps={() => {
          dismissedCount += 1
        }}
      />,
    )

    expect(screen.getByText('Planty Park')).toBeTruthy()
    expect(screen.getByText(/National Museum in Krakow/)).toBeTruthy()
    expect(screen.getByText(/~12 min transit/)).toBeTruthy()

    const toggleButtons = screen.getAllByRole('button', { name: 'Accepted' })
    expect(toggleButtons).toHaveLength(2)

    fireEvent.click(toggleButtons[1])
    expect(screen.getByRole('button', { name: 'Rejected' })).toBeTruthy()

    fireEvent.click(
      screen.getByRole('button', { name: 'Apply 1 Selected Swap' }),
    )
    expect(appliedPayloads).toHaveLength(1)
    expect(appliedPayloads[0].dayIndex).toBe(2)
    expect(appliedPayloads[0].swaps.map((s) => s.swap_id)).toEqual([
      'swap_d2_s0',
    ])

    fireEvent.click(screen.getByRole('button', { name: 'Accepted' }))
    const disabledApply = screen.getByRole('button', {
      name: 'Apply 0 Selected Swaps',
    })
    expect(disabledApply.hasAttribute('disabled')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(dismissedCount).toBe(1)
  })
})
