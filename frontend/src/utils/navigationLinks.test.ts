import { describe, expect, it } from 'vitest'
import type { DayPlan } from '../types'
import {
  buildGoogleMapsDayChunks,
  buildGoogleMapsDayUrl,
  extractDayRouteStops,
  formatRouteStopQuery,
  inferDayTravelMode,
} from './navigationLinks'

describe('navigationLinks Google Maps utilities', () => {
  it('returns null or empty list for 0 stops and search URL for 1 stop', () => {
    expect(buildGoogleMapsDayUrl([])).toBeNull()
    expect(buildGoogleMapsDayChunks([])).toEqual([])

    const singleCoordUrl = buildGoogleMapsDayUrl([
      { name: 'Belém Tower', latitude: 38.6916, longitude: -9.216 },
    ])
    expect(singleCoordUrl).toBe(
      'https://www.google.com/maps/search/?api=1&query=38.6916%2C-9.216',
    )

    const singleFallbackUrl = buildGoogleMapsDayUrl([
      { name: 'Belém Tower', address: 'Av. Brasília, Lisbon' },
    ])
    expect(singleFallbackUrl).toBe(
      'https://www.google.com/maps/search/?api=1&query=Bel%C3%A9m%20Tower%2C%20Av.%20Bras%C3%ADlia%2C%20Lisbon',
    )
  })

  it('builds single-encoded multi-stop Google Maps directions URL without double-encoding', () => {
    const url = buildGoogleMapsDayUrl(
      [
        { name: 'Hotel A', latitude: 38.7077, longitude: -9.1396 },
        { name: 'Café B', address: 'Rua do Carmo 1, Lisbon' },
        { name: 'Castle C', latitude: 38.7139, longitude: -9.1335 },
        { name: 'Dinner D', latitude: 38.7117, longitude: -9.1303 },
      ],
      'transit',
    )
    expect(url).not.toBeNull()
    expect(url).not.toContain('%252C')
    expect(url).not.toContain('%2520')

    const parsed = new URL(url ?? '')
    expect(parsed.origin + parsed.pathname).toBe(
      'https://www.google.com/maps/dir/',
    )
    expect(parsed.searchParams.get('api')).toBe('1')
    expect(parsed.searchParams.get('origin')).toBe('38.7077,-9.1396')
    expect(parsed.searchParams.get('destination')).toBe('38.7117,-9.1303')
    expect(parsed.searchParams.get('travelmode')).toBe('transit')
    expect(parsed.searchParams.get('waypoints')).toBe(
      'Café B, Rua do Carmo 1, Lisbon|38.7139,-9.1335',
    )
  })

  it('caps single URL at 11 stops (9 waypoints) and splits 15 stops into overlapping chunks', () => {
    const stops = Array.from({ length: 15 }, (_, idx) => ({
      name: `Stop ${idx + 1}`,
      latitude: 38.7 + idx * 0.001,
      longitude: -9.1 - idx * 0.001,
    }))

    const singleUrl = buildGoogleMapsDayUrl(stops, 'walking')
    const parsedSingle = new URL(singleUrl ?? '')
    const waypoints = (parsedSingle.searchParams.get('waypoints') ?? '').split(
      '|',
    )
    expect(waypoints).toHaveLength(9)
    expect(parsedSingle.searchParams.get('origin')).toBe('38.7,-9.1')
    expect(parsedSingle.searchParams.get('destination')).toBe('38.71,-9.11')

    const chunks = buildGoogleMapsDayChunks(stops, 'walking')
    expect(chunks).toHaveLength(2)
    expect(chunks[0].partIndex).toBe(1)
    expect(chunks[0].totalParts).toBe(2)
    expect(chunks[0].stopCount).toBe(11)
    expect(chunks[1].partIndex).toBe(2)
    expect(chunks[1].totalParts).toBe(2)
    expect(chunks[1].stopCount).toBe(5)

    const p1 = new URL(chunks[0].url)
    const p2 = new URL(chunks[1].url)
    expect(p2.searchParams.get('origin')).toBe(
      p1.searchParams.get('destination'),
    )
  })

  it('extracts chronological physical stops, skips non-sightseeing blocks, and infers travel mode', () => {
    const day: DayPlan = {
      day_index: 1,
      city: 'Lisbon',
      theme: 'Highlights',
      hotel: {
        name: 'Baixa Hotel',
        latitude: 38.7077,
        longitude: -9.1396,
      },
      spots: [
        { name: 'Flight TP 1205', kind: 'transit' },
        { name: 'Check-in', kind: 'checkin' },
        { name: 'Afternoon Rest', kind: 'rest' },
        { name: 'Miradouro', kind: 'sightseeing', address: 'Alfama' },
        { name: 'Castelo', kind: 'sightseeing' },
      ],
      meals: [
        { name: 'Dinner Spot', meal_type: 'dinner' },
        { name: 'Morning Café', meal_type: 'breakfast' },
        { name: 'Midday Bistro', meal_type: 'lunch' },
      ],
      transport: [{ mode: 'metro' }],
      notes: [],
    }

    const stops = extractDayRouteStops(day, 'Portugal')
    expect(stops.map((s) => s.name)).toEqual([
      'Baixa Hotel',
      'Morning Café',
      'Miradouro',
      'Midday Bistro',
      'Castelo',
      'Dinner Spot',
    ])
    expect(formatRouteStopQuery(stops[0])).toBe('38.7077,-9.1396')
    expect(formatRouteStopQuery(stops[2])).toBe('Miradouro, Alfama')
    expect(formatRouteStopQuery(stops[4])).toBe('Castelo, Lisbon')
    expect(inferDayTravelMode(day)).toBe('transit')

    expect(inferDayTravelMode({ ...day, transport: [{ mode: 'taxi' }] })).toBe(
      'driving',
    )
    expect(inferDayTravelMode({ ...day, transport: [] })).toBe('walking')
  })
})
