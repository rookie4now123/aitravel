// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { TravelLeg } from '../../types'
import IntercityLegsSection from './IntercityLegsSection'

describe('IntercityLegsSection flight details & booking links', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders airline, multi-segment flight numbers, stops, verified badge, and clickable booking link', () => {
    const legs: TravelLeg[] = [
      {
        from_city: 'Warsaw',
        to_city: 'Miami',
        mode: 'flight',
        departure_day: 1,
        departure_date: '2026-07-01',
        carrier: 'LOT Polish Airlines / United',
        service_number: 'LO 3 / UA 120',
        flight_numbers: ['LO 3', 'UA 120'],
        departure_hub: 'WAW',
        arrival_hub: 'MIA',
        departure_time: '19:00',
        arrival_time: '03:05',
        arrival_day_offset: 1,
        stops: 1,
        is_estimated: false,
        estimated_distance_km: 8500,
        estimated_duration_hours: 14.1,
        estimated_cost: 1180,
        booking_url: 'https://www.google.com/travel/flights?tfs=LO3UA120',
      },
      {
        from_city: 'Miami',
        to_city: 'Los Angeles',
        mode: 'flight',
        departure_day: 4,
        departure_date: '2026-07-04',
        departure_time: '09:30',
        arrival_time: '15:00',
        arrival_day_offset: 0,
        is_estimated: true,
        estimated_distance_km: 3760,
        estimated_duration_hours: 5.5,
        estimated_cost: 520,
        booking_url:
          'https://www.google.com/travel/flights?q=Flights+from+Miami+to+Los+Angeles+on+2026-07-04',
      },
    ]

    render(<IntercityLegsSection legs={legs} />)

    expect(screen.getByText('LOT Polish Airlines / United')).toBeTruthy()
    expect(screen.getByText('LO 3 / UA 120')).toBeTruthy()
    expect(screen.getByText('1 stop(s)')).toBeTruthy()
    expect(screen.getByText('Verified schedule')).toBeTruthy()
    expect(screen.getByText('Estimated window')).toBeTruthy()

    const bookLink = screen.getByRole('link', { name: 'Book / Buy Ticket ↗' })
    expect(bookLink.getAttribute('href')).toBe(
      'https://www.google.com/travel/flights?tfs=LO3UA120',
    )

    const fallbackLink = screen.getByRole('link', {
      name: 'Check Live Schedule & Fares ↗',
    })
    expect(fallbackLink.getAttribute('href')).toBe(
      'https://www.google.com/travel/flights?q=Flights+from+Miami+to+Los+Angeles+on+2026-07-04',
    )
  })
})
