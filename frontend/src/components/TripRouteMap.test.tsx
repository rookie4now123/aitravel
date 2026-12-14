// @vitest-environment jsdom
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { clearStreetRouteCache } from '../utils/streetRouting'
import TripRouteMap from './TripRouteMap'

function stubMatchMedia(reduced: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' ? reduced : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
}

function installFakeLeaflet() {
  const polylines: Array<{ coords: any[]; options: Record<string, any> }> = []
  const markers: Array<{
    coord: [number, number]
    options: Record<string, any>
    el: HTMLElement
    setIconCalls: number
  }> = []
  const flyToBoundsCalls: any[] = []
  const fitBoundsCalls: any[] = []

  const makeLayerGroup = () => {
    const children: any[] = []
    return {
      addTo() {
        return this
      },
      clearLayers() {
        children.length = 0
      },
      getChildren: () => children,
    }
  }

  const fakeMap = {
    _loaded: true,
    setView: vi.fn(),
    flyTo: vi.fn(),
    flyToBounds: vi.fn((...args: any[]) => flyToBoundsCalls.push(args)),
    fitBounds: vi.fn((...args: any[]) => fitBoundsCalls.push(args)),
    invalidateSize: vi.fn(),
    removeLayer: vi.fn(),
    remove: vi.fn(),
  }

  window.L = {
    map: vi.fn(() => fakeMap),
    tileLayer: vi.fn(() => ({
      addTo: vi.fn(function (this: any) {
        return this
      }),
      setUrl: vi.fn(),
    })),
    layerGroup: vi.fn(() => makeLayerGroup()),
    latLngBounds: vi.fn((coords: Array<[number, number]>) => ({
      _coords: coords,
      getNorthEast: () => ({
        equals: () => coords.length <= 1,
      }),
      getSouthWest: () => ({}),
      getCenter: () => coords[0] ?? [0, 0],
    })),
    divIcon: vi.fn((opts: Record<string, any>) => opts),
    polyline: vi.fn((coords: any[], options: Record<string, any>) => {
      const entry = { coords, options }
      polylines.push(entry)
      return {
        bindTooltip: vi.fn(),
        setLatLngs: vi.fn((next: any[]) => {
          entry.coords = next
        }),
        on: vi.fn(),
        addTo: vi.fn(),
      }
    }),
    marker: vi.fn(
      (coord: [number, number], options: Record<string, any> = {}) => {
        const container = document.createElement('div')
        if (options.icon?.html) {
          container.innerHTML = options.icon.html
        }
        const entry = { coord, options, el: container, setIconCalls: 0 }
        markers.push(entry)
        return {
          bindPopup: vi.fn(),
          addTo: vi.fn(),
          on: vi.fn(),
          setLatLng: vi.fn((next: [number, number]) => {
            entry.coord = next
          }),
          setIcon: vi.fn(() => {
            entry.setIconCalls += 1
          }),
          getElement: () => container,
        }
      },
    ),
    circleMarker: vi.fn(() => ({
      bindPopup: vi.fn(),
      addTo: vi.fn(),
    })),
  }

  return { polylines, markers, flyToBoundsCalls, fitBoundsCalls, fakeMap }
}

afterEach(() => {
  vi.useRealTimers()
  clearStreetRouteCache()
  cleanup()
  delete window.L
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('TripRouteMap day tabs & cinematic playback', () => {
  it('renders day filter tabs from dayCities and validLegs even if spot coordinates are missing', () => {
    render(
      <TripRouteMap
        routingBaseUrls={{
          foot: 'http://127.0.0.1:9/routed-foot/route/v1/foot',
          car: 'http://127.0.0.1:9/routed-car/route/v1/driving',
        }}
        points={[]}
        intercityLegs={[
          {
            from_city: 'Warsaw',
            to_city: 'Beijing',
            mode: 'flight',
            departure_day: 1,
            estimated_cost: 900,
            from_latitude: 52.2297,
            from_longitude: 21.0122,
            to_latitude: 39.9042,
            to_longitude: 116.4074,
          },
          {
            from_city: 'Beijing',
            to_city: 'Warsaw',
            mode: 'flight',
            departure_day: 3,
            estimated_cost: 900,
            from_latitude: 39.9042,
            from_longitude: 116.4074,
            to_latitude: 52.2297,
            to_longitude: 21.0122,
          },
        ]}
        origin="Warsaw"
        dayCities={{ 1: 'Beijing', 2: 'Beijing', 3: 'Beijing' }}
      />,
    )

    expect(screen.getByText('Full Route (2 legs)')).toBeTruthy()
    expect(screen.getByText('Day 1 · Beijing')).toBeTruthy()
    expect(screen.getByText('Day 2 · Beijing')).toBeTruthy()
    expect(screen.getByText('Day 3 · Beijing')).toBeTruthy()
  })

  it('draws flowing flight & Hotel -> Spot paths, radar focus rings, and supports Play/Pause/Speed/Next/Stop', async () => {
    vi.useFakeTimers()
    stubMatchMedia(false)
    const leaflet = installFakeLeaflet()
    const onSelectDay = vi.fn()

    render(
      <TripRouteMap
        routingBaseUrls={{
          foot: 'http://127.0.0.1:9/routed-foot/route/v1/foot',
          car: 'http://127.0.0.1:9/routed-car/route/v1/driving',
        }}
        points={[
          {
            key: 'hotel-1',
            dayIndex: 1,
            city: 'Barcelona',
            date: '2026-12-10',
            theme: 'Arrival',
            name: 'Hotel Arts',
            address: 'Carrer de la Marina',
            latitude: 41.3868,
            longitude: 2.1965,
            description: 'Luxury hotel',
            kind: 'hotel',
          },
          {
            key: 'spot-1',
            dayIndex: 1,
            city: 'Barcelona',
            date: '2026-12-10',
            theme: 'Arrival',
            name: 'Sagrada Família',
            address: 'Carrer de Mallorca',
            latitude: 41.4036,
            longitude: 2.1744,
            description: 'Basilica',
            kind: 'spot',
          },
        ]}
        intercityLegs={[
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
        ]}
        origin="Warsaw"
        onSelectDay={onSelectDay}
      />,
    )

    // Flush Leaflet promise microtask
    await act(async () => {
      await Promise.resolve()
    })

    // Tile layer loads via backend proxy without exposing Carto keys in URL
    expect(window.L.tileLayer).toHaveBeenCalledWith(
      expect.stringMatching(
        /\/maps\/tiles\/voyager\/\{z\}\/\{x\}\/\{y\}\{r\}\.png$/,
      ),
      expect.objectContaining({ maxZoom: 20 }),
    )
    const tileUrl = (window.L.tileLayer as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0] as string
    expect(tileUrl).not.toContain('key=')
    expect(tileUrl).not.toContain('basemaps.cartocdn.com')

    // Flowing flight arc class applied
    expect(
      leaflet.polylines.some(
        (p) => p.options.className === 'miro-map-flow-arc',
      ),
    ).toBe(true)

    // Selecting Day 1 recommends Drive (>2.5km hop) and toggling Walk draws teal Hotel -> Spot flow line
    fireEvent.click(screen.getByText('Day 1 · Barcelona'))
    expect(
      leaflet.polylines.some(
        (p) =>
          p.options.className === 'miro-map-local-flow' &&
          p.options.color === '#4262ff',
      ),
    ).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /Walk/i }))
    expect(
      leaflet.polylines.some(
        (p) =>
          p.options.className === 'miro-map-local-flow' &&
          p.options.color === '#0fbcb0',
      ),
    ).toBe(true)
    expect(
      leaflet.markers.some(
        (m) => m.options.icon?.className === 'custom-focus-radar',
      ),
    ).toBe(true)

    // Start single-day cinematic playback
    const playBtn = screen.getByRole('button', { name: /Play Day 1/i })
    fireEvent.click(playBtn)

    expect(screen.getByText('Step 1 / 2')).toBeTruthy()
    expect(screen.getByText('Warsaw → Barcelona')).toBeTruthy()
    expect(leaflet.flyToBoundsCalls.length).toBeGreaterThan(0)

    // Toggle 1x -> 2x speed
    const speedBtn = screen.getByRole('button', { name: /Replay speed 1x/i })
    fireEvent.click(speedBtn)
    expect(
      screen.getByRole('button', { name: /Replay speed 2x/i }),
    ).toBeTruthy()

    // Pause and Resume
    fireEvent.click(screen.getByRole('button', { name: /Pause/i }))
    expect(screen.getByRole('button', { name: /Resume/i })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Resume/i }))
    expect(screen.getByRole('button', { name: /Pause/i })).toBeTruthy()

    // Skip to Step 2 (Hotel Arts -> Sagrada Família)
    fireEvent.click(screen.getByRole('button', { name: 'Next step' }))
    expect(screen.getByText('Step 2 / 2')).toBeTruthy()
    expect(screen.getByText('Hotel Arts → Sagrada Família')).toBeTruthy()
    expect(onSelectDay).toHaveBeenCalledWith(1)

    // No per-frame icon recreation occurred on vehicle markers
    const vehicleMarkers = leaflet.markers.filter(
      (m) => m.options.icon?.className === 'custom-playback-vehicle',
    )
    expect(vehicleMarkers.length).toBeGreaterThan(0)
    expect(vehicleMarkers.every((m) => m.setIconCalls === 0)).toBe(true)

    // Stop single-day replay resets to idle while staying on Day 1
    fireEvent.click(screen.getByRole('button', { name: 'Stop replay' }))
    expect(screen.getByRole('button', { name: /Play Day 1/i })).toBeTruthy()
    expect(onSelectDay).toHaveBeenLastCalledWith(1)
  })

  it('snaps playback immediately without rAF animation when prefers-reduced-motion is enabled', async () => {
    vi.useFakeTimers()
    stubMatchMedia(true)
    const leaflet = installFakeLeaflet()

    render(
      <TripRouteMap
        routingBaseUrls={{
          foot: 'http://127.0.0.1:9/routed-foot/route/v1/foot',
          car: 'http://127.0.0.1:9/routed-car/route/v1/driving',
        }}
        points={[
          {
            key: 'hotel-1',
            dayIndex: 1,
            city: 'Barcelona',
            date: '2026-12-10',
            theme: 'Arrival',
            name: 'Hotel Arts',
            address: 'Carrer de la Marina',
            latitude: 41.3868,
            longitude: 2.1965,
            description: 'Luxury hotel',
            kind: 'hotel',
          },
          {
            key: 'spot-1',
            dayIndex: 1,
            city: 'Barcelona',
            date: '2026-12-10',
            theme: 'Arrival',
            name: 'Sagrada Família',
            address: 'Carrer de Mallorca',
            latitude: 41.4036,
            longitude: 2.1744,
            description: 'Basilica',
            kind: 'spot',
          },
        ]}
      />,
    )

    await act(async () => {
      await Promise.resolve()
    })

    fireEvent.click(screen.getByRole('button', { name: /Play Trip/i }))
    expect(leaflet.fitBoundsCalls.length).toBeGreaterThan(0)
    expect(
      leaflet.markers.some(
        (m) => m.options.icon?.className === 'custom-playback-radar',
      ),
    ).toBe(true)

    act(() => {
      vi.advanceTimersByTime(1500)
    })
    expect(screen.getByRole('button', { name: /Play Trip/i })).toBeTruthy()
  })

  it('scopes playback to selected day, fetches OSRM street routes, and renders turn-by-turn guide', async () => {
    stubMatchMedia(false)
    const leaflet = installFakeLeaflet()
    const onSelectDay = vi.fn()
    const requests: string[] = []

    const server = createServer((req, res) => {
      requests.push(req.url ?? '')
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          routes: [
            {
              legs: [
                {
                  distance: 1400,
                  duration: 960,
                  steps: [
                    {
                      name: 'Gran Via',
                      distance: 1400,
                      duration: 960,
                      maneuver: { type: 'depart' },
                      geometry: {
                        coordinates: [
                          [-3.7038, 40.4168],
                          [-3.701, 40.419],
                        ],
                      },
                    },
                  ],
                },
                {
                  distance: 850,
                  duration: 600,
                  steps: [
                    {
                      name: 'Calle de Alcalá',
                      distance: 850,
                      duration: 600,
                      maneuver: { type: 'turn', modifier: 'right' },
                      geometry: {
                        coordinates: [
                          [-3.701, 40.419],
                          [-3.692, 40.415],
                        ],
                      },
                    },
                  ],
                },
              ],
            },
          ],
        }),
      )
    })

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve())
    })
    const addr = server.address() as AddressInfo
    const baseUrl = `http://127.0.0.1:${addr.port}`

    try {
      render(
        <TripRouteMap
          routingBaseUrls={{
            foot: `${baseUrl}/routed-foot/route/v1/foot`,
            car: `${baseUrl}/routed-car/route/v1/driving`,
          }}
          points={[
            {
              key: 'hotel-m1',
              dayIndex: 1,
              city: 'Madrid',
              date: '2026-12-10',
              theme: 'Center',
              name: 'Hotel Gran Via',
              address: 'Gran Via 10',
              latitude: 40.4168,
              longitude: -3.7038,
              description: 'Hotel',
              kind: 'hotel',
            },
            {
              key: 'spot-m1',
              dayIndex: 1,
              city: 'Madrid',
              date: '2026-12-10',
              theme: 'Art',
              name: 'Prado Museum',
              address: 'Paseo del Prado',
              latitude: 40.419,
              longitude: -3.701,
              description: 'Museum',
              kind: 'spot',
            },
            {
              key: 'meal-m1',
              dayIndex: 1,
              city: 'Madrid',
              date: '2026-12-10',
              theme: 'dinner',
              name: 'Sobrino de Botín',
              address: 'Calle Cuchilleros',
              latitude: 40.415,
              longitude: -3.692,
              description: 'Dinner',
              kind: 'meal',
            },
          ]}
          onSelectDay={onSelectDay}
        />,
      )

      await act(async () => {
        await Promise.resolve()
      })

      fireEvent.click(screen.getByText('Day 1 · Madrid'))

      expect(screen.getByRole('button', { name: /Play Day 1/i })).toBeTruthy()
      expect(screen.getByText('🧭 Day 1 Guide (2 hops)')).toBeTruthy()

      await waitFor(() => {
        expect(screen.getByText(/16 min · 1.4 km/)).toBeTruthy()
      })
      expect(requests[0]).toContain('/routed-foot/route/v1/foot/')

      // Expand turn-by-turn steps for the first hop
      fireEvent.click(screen.getByText(/Hotel Gran Via → 1\. Prado Museum/i))
      expect(screen.getByText('Head along Gran Via')).toBeTruthy()

      // Switch to Drive mode and confirm OSRM car endpoint is called
      fireEvent.click(screen.getByRole('button', { name: /Drive/i }))
      await waitFor(() => {
        expect(
          requests.some((r) => r.includes('/routed-car/route/v1/driving/')),
        ).toBe(true)
      })

      // Stopping single-day playback keeps the map scoped on Day 1
      fireEvent.click(screen.getByRole('button', { name: /Play Day 1/i }))
      fireEvent.click(screen.getByRole('button', { name: 'Stop replay' }))
      expect(onSelectDay).toHaveBeenLastCalledWith(1)
      expect(leaflet.polylines.length).toBeGreaterThan(0)
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
      })
    }
  })

  it('drops out-of-continent outlier hotel pins so Day 1 does not zoom or route across the Atlantic', async () => {
    stubMatchMedia(false)
    const leaflet = installFakeLeaflet()

    render(
      <TripRouteMap
        routingBaseUrls={{
          foot: 'http://127.0.0.1:9/routed-foot/route/v1/foot',
          car: 'http://127.0.0.1:9/routed-car/route/v1/driving',
        }}
        points={[
          {
            key: 'hotel-milan-bad',
            dayIndex: 1,
            city: 'Milan',
            date: '2026-12-10',
            theme: 'Accommodation',
            name: 'Hotel Milano Centro',
            address: 'Rondônia, Brazil',
            latitude: -11.4387,
            longitude: -61.4472,
            description: 'Hotel',
            kind: 'hotel',
          },
          {
            key: 'spot-duomo',
            dayIndex: 1,
            city: 'Milan',
            date: '2026-12-10',
            theme: 'Duomo',
            name: 'Milan Cathedral',
            address: 'Piazza del Duomo, Milan',
            latitude: 45.4641,
            longitude: 9.1919,
            description: 'Cathedral',
            kind: 'spot',
          },
        ]}
        intercityLegs={[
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
        ]}
        origin="Warsaw"
      />,
    )

    await act(async () => {
      await Promise.resolve()
    })

    fireEvent.click(screen.getByText('Day 1 · Milan'))

    expect(screen.queryByText(/Hotel Milano Centro/i)).toBeNull()
    expect(screen.queryByText(/Day 1 Guide/i)).toBeNull()
    expect(leaflet.markers.every((m) => m.coord[0] > 0)).toBe(true)
  })
})
