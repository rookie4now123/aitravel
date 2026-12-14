import { describe, expect, it } from 'vitest'
import {
  buildCurvedArcPoints,
  buildDayWaypointChain,
  buildLocalPathPoints,
  buildTripPlaybackSteps,
  computeHeadingDegrees,
  filterOutlierDayPoints,
  samplePathAt,
} from './mapGeometry'
import type { MinimalMapPoint } from './mapGeometry'
import type { TravelLeg } from '../types'

describe('mapGeometry utilities', () => {
  it('builds northward curved arcs and collapses tiny distances cleanly', () => {
    const arc = buildCurvedArcPoints([52.23, 21.01], [41.39, 2.17], 1, 20)
    expect(arc).toHaveLength(21)
    expect(arc[0]).toEqual([52.23, 21.01])
    expect(arc[arc.length - 1]).toEqual([41.39, 2.17])
    expect(arc[10][0]).toBeGreaterThan((52.23 + 41.39) / 2)

    const tiny = buildCurvedArcPoints([41.39, 2.17], [41.3901, 2.1701])
    expect(tiny).toEqual([
      [41.39, 2.17],
      [41.3901, 2.1701],
    ])

    const local = buildLocalPathPoints([41.39, 2.17], [41.4, 2.18], 10)
    expect(local).toHaveLength(11)
  })

  it('computes Web Mercator compass headings and samples progressive trails', () => {
    expect(computeHeadingDegrees([40, 0], [41, 0])).toBeCloseTo(0, 1)
    expect(computeHeadingDegrees([0, 0], [0, 1])).toBeCloseTo(90, 1)
    expect(computeHeadingDegrees([0, 1], [0, 0])).toBeCloseTo(-90, 1)
    expect(computeHeadingDegrees([41, 0], [40, 0])).toBeCloseTo(180, 1)

    const path: [number, number][] = [
      [0, 0],
      [0, 10],
      [10, 10],
    ]
    const start = samplePathAt(path, -0.5)
    expect(start.position).toEqual([0, 0])
    expect(start.trail).toHaveLength(2)

    const mid = samplePathAt(path, 0.5)
    expect(mid.position).toEqual([0, 10])
    expect(mid.headingDeg).toBeCloseTo(0, 1)

    const end = samplePathAt(path, 1.5)
    expect(end.position).toEqual([10, 10])
    expect(end.trail[end.trail.length - 1]).toEqual([10, 10])

    // Arc-length sampling keeps constant speed across uneven street vertices
    const uneven: [number, number][] = [
      [0, 0],
      [0, 1],
      [0, 2],
      [0, 10],
    ]
    const half = samplePathAt(uneven, 0.5)
    expect(half.position[0]).toBeCloseTo(0, 4)
    expect(half.position[1]).toBeCloseTo(5, 2)
  })

  it('orders Hotel -> Breakfast -> Spots + Lunch -> Dinner, scopes playback, and applies routed paths', () => {
    const legs: TravelLeg[] = [
      {
        from_city: 'Warsaw',
        to_city: 'Barcelona',
        mode: 'flight',
        departure_day: 1,
        estimated_duration_hours: 3.1,
        estimated_distance_km: 1860,
        estimated_cost: 320,
        from_latitude: 52.2297,
        from_longitude: 21.0122,
        to_latitude: 41.3874,
        to_longitude: 2.1686,
      },
      {
        from_city: 'Barcelona',
        to_city: 'Warsaw',
        mode: 'flight',
        departure_day: 2,
        estimated_duration_hours: 3.1,
        estimated_distance_km: 1860,
        estimated_cost: 320,
        from_latitude: 41.3874,
        from_longitude: 2.1686,
        to_latitude: 52.2297,
        to_longitude: 21.0122,
      },
    ]

    const points: MinimalMapPoint[] = [
      {
        key: 'hotel-1',
        dayIndex: 1,
        city: 'Barcelona',
        date: '2026-12-10',
        theme: 'Arrival',
        name: 'Hotel Arts',
        latitude: 41.3868,
        longitude: 2.1965,
        kind: 'hotel',
      },
      {
        key: 'meal-1',
        dayIndex: 1,
        city: 'Barcelona',
        date: '2026-12-10',
        theme: 'dinner',
        name: 'El Nacional',
        latitude: 41.3905,
        longitude: 2.1681,
        kind: 'meal',
      },
      {
        key: 'meal-0',
        dayIndex: 1,
        city: 'Barcelona',
        date: '2026-12-10',
        theme: 'breakfast',
        name: 'Federal Café',
        latitude: 41.377,
        longitude: 2.165,
        kind: 'meal',
      },
      {
        key: 'spot-1',
        dayIndex: 1,
        city: 'Barcelona',
        date: '2026-12-10',
        theme: 'Arrival',
        name: 'Barceloneta Beach',
        latitude: 41.3784,
        longitude: 2.1925,
        kind: 'spot',
      },
      {
        key: 'spot-2',
        dayIndex: 2,
        city: 'Barcelona',
        date: '2026-12-11',
        theme: 'Gaudí',
        name: 'Sagrada Família',
        latitude: 41.4036,
        longitude: 2.1744,
        kind: 'spot',
      },
    ]

    const day1Chain = buildDayWaypointChain(
      points.filter((p) => p.dayIndex === 1),
    )
    expect(day1Chain.map((w) => w.name)).toEqual([
      'Hotel Arts',
      'Federal Café',
      'Barceloneta Beach',
      'El Nacional',
    ])

    const steps = buildTripPlaybackSteps(points, legs)
    expect(steps.map((s) => s.kind)).toEqual([
      'intercity',
      'local',
      'local',
      'local',
      'spot_only',
      'intercity',
    ])
    expect(steps[0].label).toBe('Warsaw → Barcelona')
    expect(steps[1].label).toBe('Hotel Arts → Federal Café')
    expect(steps[2].label).toBe('Federal Café → Barceloneta Beach')
    expect(steps[3].label).toBe('Barceloneta Beach → El Nacional')
    expect(steps[4].label).toBe('Sagrada Família')
    expect(steps[5].label).toBe('Barcelona → Warsaw')

    const routedPaths = new Map([
      [
        'day-1-hop-0',
        {
          path: [
            [41.3868, 2.1965] as [number, number],
            [41.38, 2.18] as [number, number],
            [41.377, 2.165] as [number, number],
          ],
          mode: 'car' as const,
          distanceMeters: 2400,
          durationSeconds: 480,
        },
      ],
    ])
    const day1Steps = buildTripPlaybackSteps(points, legs, {
      scopeDay: 1,
      routedPaths,
    })
    expect(day1Steps.map((s) => s.id)).toEqual([
      'leg-0-Warsaw-Barcelona',
      'day-1-hop-0',
      'day-1-hop-1',
      'day-1-hop-2',
    ])
    expect(day1Steps[1].kind === 'local' && day1Steps[1].travelMode).toBe('car')
    expect(day1Steps[1].sublabel).toContain('Drive · 8 min · 2.4 km')
  })

  it('filters out-of-continent outlier pins from daily points using leg anchors and cluster medoids', () => {
    const withLeg = filterOutlierDayPoints(
      [
        {
          key: 'hotel-br',
          dayIndex: 1,
          city: 'Milan',
          date: '2026-12-10',
          theme: 'Accommodation',
          name: 'Hotel Milano Centro',
          latitude: -11.4387,
          longitude: -61.4472,
          kind: 'hotel',
        },
        {
          key: 'spot-duomo',
          dayIndex: 1,
          city: 'Milan',
          date: '2026-12-10',
          theme: 'Landmarks',
          name: 'Milan Cathedral',
          latitude: 45.4641,
          longitude: 9.1919,
          kind: 'spot',
        },
      ],
      [
        {
          from_city: 'Warsaw',
          to_city: 'Milan',
          mode: 'flight',
          departure_day: 1,
          estimated_cost: 220,
          from_latitude: 52.2297,
          from_longitude: 21.0122,
          to_latitude: 45.4642,
          to_longitude: 9.19,
        },
      ],
    )
    expect(withLeg.map((p) => p.name)).toEqual(['Milan Cathedral'])

    const withoutLeg = filterOutlierDayPoints([
      {
        key: 'hotel-br',
        dayIndex: 1,
        city: 'Milan',
        date: '2026-12-10',
        theme: 'Accommodation',
        name: 'Hotel Milano Centro',
        latitude: -11.4387,
        longitude: -61.4472,
        kind: 'hotel',
      },
      {
        key: 'spot-duomo',
        dayIndex: 1,
        city: 'Milan',
        date: '2026-12-10',
        theme: 'Landmarks',
        name: 'Milan Cathedral',
        latitude: 45.4641,
        longitude: 9.1919,
        kind: 'spot',
      },
    ])
    expect(withoutLeg.map((p) => p.name)).toEqual(['Milan Cathedral'])
  })
})
