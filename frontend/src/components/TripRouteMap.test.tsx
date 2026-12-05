// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import TripRouteMap from './TripRouteMap'

afterEach(() => {
  cleanup()
})

describe('TripRouteMap day tabs', () => {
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
})
