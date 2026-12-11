// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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
  cleanup()
  delete window.L
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('TripRouteMap day tabs & cinematic playback', () => {
  it('renders day filter tabs from dayCities and validLegs even if spot coordinates are missing', () => {
    render(
      <TripRouteMap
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

    // Flowing flight arc class applied
    expect(
      leaflet.polylines.some(
        (p) => p.options.className === 'miro-map-flow-arc',
      ),
    ).toBe(true)

    // Selecting Day 1 adds teal Hotel -> Spot flow line and focused pin radar ring
    fireEvent.click(screen.getByText('Day 1 · Barcelona'))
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

    // Start cinematic playback
    const playBtn = screen.getByRole('button', { name: /Play Trip/i })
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

    // Stop replay cleanly resets to idle and full route
    fireEvent.click(screen.getByRole('button', { name: 'Stop replay' }))
    expect(screen.getByRole('button', { name: /Play Trip/i })).toBeTruthy()
    expect(onSelectDay).toHaveBeenLastCalledWith('all')
  })

  it('snaps playback immediately without rAF animation when prefers-reduced-motion is enabled', async () => {
    vi.useFakeTimers()
    stubMatchMedia(true)
    const leaflet = installFakeLeaflet()

    render(
      <TripRouteMap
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
})
