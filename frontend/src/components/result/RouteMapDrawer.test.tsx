// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { RouteMapDrawer } from './RouteMapDrawer'

afterEach(() => {
  cleanup()
})

describe('RouteMapDrawer', () => {
  it('renders nothing when closed and mounts dialog with TripRouteMap when open', () => {
    const onClose = vi.fn()
    const { rerender } = render(
      <RouteMapDrawer
        isOpen={false}
        onClose={onClose}
        points={[]}
        selectedDay="all"
        onSelectDay={vi.fn()}
      />,
    )

    expect(screen.queryByRole('dialog')).toBeNull()

    rerender(
      <RouteMapDrawer
        isOpen={true}
        onClose={onClose}
        points={[]}
        selectedDay="all"
        onSelectDay={vi.fn()}
      />,
    )

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText(/Interactive Route Map/i)).toBeTruthy()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
