// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { RouteMapDrawer } from './RouteMapDrawer'
import type { TripMapPoint } from '../TripRouteMap'

afterEach(() => {
  cleanup()
})

const SAMPLE_POINTS: TripMapPoint[] = [
  {
    key: 'spot-1',
    dayIndex: 1,
    city: 'Paris',
    date: '2026-12-10',
    theme: 'Landmarks',
    name: 'Eiffel Tower',
    address: '5 Avenue Anatole France, Paris',
    latitude: 48.8584,
    longitude: 2.2945,
    description: 'Morning visit',
    kind: 'spot',
  },
  {
    key: 'meal-1',
    dayIndex: 1,
    city: 'Paris',
    date: '2026-12-10',
    theme: 'lunch',
    name: 'Cafe Constant',
    address: '139 Rue Saint-Dominique, Paris',
    latitude: 48.8589,
    longitude: 2.3037,
    description: 'Bistro lunch',
    kind: 'meal',
  },
  {
    key: 'hotel-2',
    dayIndex: 2,
    city: 'Paris',
    date: '2026-12-11',
    theme: 'Accommodation',
    name: 'Hotel Le Six',
    address: '14 Rue Stanislas, Paris',
    latitude: 48.8442,
    longitude: 2.3279,
    description: 'Boutique stay',
    kind: 'hotel',
  },
]

describe('RouteMapDrawer', () => {
  it('renders nothing when closed and mounts a solid centered modal with pin counts including meals & hotels', async () => {
    const onClose = vi.fn()
    const { rerender } = render(
      <RouteMapDrawer
        isOpen={false}
        onClose={onClose}
        points={SAMPLE_POINTS}
        selectedDay="all"
        onSelectDay={vi.fn()}
      />,
    )

    expect(screen.queryByRole('dialog')).toBeNull()

    rerender(
      <RouteMapDrawer
        isOpen={true}
        onClose={onClose}
        points={SAMPLE_POINTS}
        selectedDay="all"
        onSelectDay={vi.fn()}
      />,
    )

    const dialog = screen.getByRole('dialog')
    expect(dialog).toBeTruthy()
    expect(screen.getByText(/Interactive Route Map/i)).toBeTruthy()
    expect(screen.getByText('3 pins visible')).toBeTruthy()
    expect(await screen.findByText('🟠 🍽 Restaurant')).toBeTruthy()

    const panel = dialog.firstElementChild
    expect(panel?.className).toContain('bg-[var(--miro-canvas)]')
    expect(panel?.className).toContain('w-[min(1140px,94vw)]')

    // Filtering by Day 1 updates header pin count cleanly
    rerender(
      <RouteMapDrawer
        isOpen={true}
        onClose={onClose}
        points={SAMPLE_POINTS}
        selectedDay={1}
        onSelectDay={vi.fn()}
      />,
    )
    expect(screen.getByText('2 pins visible')).toBeTruthy()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
