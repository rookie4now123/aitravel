// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import * as api from '../services/api'
import type { TripSummaryItem } from '../types'
import { REDUCED_MOTION_FADE_MS } from '../utils/motion'
import History from './History'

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

const SAMPLE_TRIPS: TripSummaryItem[] = [
  {
    trip_id: 'trip-1',
    destination: 'Tokyo',
    summary: 'Shibuya and Asakusa',
    created_at: '2026-12-01T10:00:00Z',
  },
  {
    trip_id: 'trip-2',
    destination: 'Paris',
    summary: 'Louvre and cafes',
    created_at: '2026-12-01T10:00:00Z',
  },
  {
    trip_id: 'trip-3',
    destination: 'Kyoto · Tokyo Rail',
    summary: 'Temples and bullet train',
    created_at: '2026-12-01T10:00:00Z',
  },
  {
    trip_id: 'trip-4',
    destination: 'Osaka · Tokyo Food',
    summary: 'Street food tour',
    created_at: '2026-12-01T10:00:00Z',
  },
]

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function installThreeColGridRectMock() {
  const originalGetBCR = Element.prototype.getBoundingClientRect
  Element.prototype.getBoundingClientRect = function () {
    const el = this as HTMLElement
    if (el.dataset.tripCardId && el.parentElement) {
      const idx = Array.from(el.parentElement.children).indexOf(el)
      const col = idx % 3
      const row = Math.floor(idx / 3)
      const left = col * 320
      const top = 100 + row * 240
      return {
        x: left,
        y: top,
        left,
        top,
        right: left + 300,
        bottom: top + 210,
        width: 300,
        height: 210,
        toJSON: () => ({}),
      }
    }
    return originalGetBCR.call(this)
  }
  return () => {
    Element.prototype.getBoundingClientRect = originalGetBCR
  }
}

describe('History Saved Trips filter & delete grid reflow', () => {
  it('slides matching cards without diagonal wraps while fading out non-matches cleanly', async () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })
    vi.spyOn(api, 'listTrips').mockResolvedValue({
      total: SAMPLE_TRIPS.length,
      items: SAMPLE_TRIPS,
    })
    vi.spyOn(api, 'deleteTrip').mockResolvedValue()

    const animateCalls: Array<{
      target: HTMLElement
      keyframes: Keyframe[]
      options: KeyframeAnimationOptions
    }> = []
    const originalAnimate = Element.prototype.animate
    Element.prototype.animate = function (
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      animateCalls.push({
        target: this as HTMLElement,
        keyframes: Array.isArray(keyframes) ? keyframes : [],
        options: typeof options === 'object' ? options : {},
      })
      return {
        cancel: vi.fn(),
        onfinish: null,
        oncancel: null,
      } as unknown as Animation
    }
    const restoreRects = installThreeColGridRectMock()

    try {
      render(<History active activeUserId={null} onOpenTrip={vi.fn()} />)

      await waitFor(() => {
        expect(screen.getByText('Paris')).toBeTruthy()
      })

      // Filter "Tokyo" -> trip-2 (Paris) exits; trip-3 slides left in row 0;
      // trip-4 wraps from Row 1 col 0 (0, 340) to Row 0 col 2 (640, 100).
      fireEvent.change(
        screen.getByPlaceholderText('Filter by destination...'),
        {
          target: { value: 'Tokyo' },
        },
      )

      const exitCall = animateCalls.find(
        (c) => c.target.dataset.exitingTripId === 'trip-2',
      )
      expect(exitCall).toBeDefined()
      expect(exitCall?.options.duration).toBe(72) // 30% of 240ms
      expect(exitCall?.keyframes).toEqual([
        { opacity: 1, transform: 'scale(1)' },
        { opacity: 0, transform: 'scale(0.96)' },
      ])

      const slideCall = animateCalls.find(
        (c) => c.target.dataset.tripCardId === 'trip-3',
      )
      expect(slideCall?.keyframes).toEqual([
        { transform: 'translate3d(320px, 0px, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ])
      expect(slideCall?.options).toEqual({
        duration: 240,
        delay: 0,
        easing: 'ease-in-out',
        fill: 'backwards',
      })

      const wrapCall = animateCalls.find(
        (c) => c.target.dataset.tripCardId === 'trip-4',
      )
      expect(wrapCall?.keyframes).toEqual([
        { opacity: 1, transform: 'translate3d(-640px, 240px, 0)' },
        {
          opacity: 0,
          offset: 0.44,
          transform: 'translate3d(-736px, 240px, 0)',
        },
        { opacity: 0, offset: 0.56, transform: 'translate3d(96px, 0, 0)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ])
      expect(wrapCall?.options.delay).toBe(25)

      // Delete first remaining card (trip-1) -> remaining cards glide & exit fades
      animateCalls.length = 0
      const deleteButtons = screen.getAllByRole('button', { name: 'Delete' })
      fireEvent.click(deleteButtons[0])
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))

      await waitFor(() => {
        expect(screen.queryByText('Tokyo')).toBeNull()
      })

      const deleteExit = animateCalls.find(
        (c) => c.target.dataset.exitingTripId === 'trip-1',
      )
      expect(deleteExit?.options.duration).toBe(72)
      const reflowAfterDelete = animateCalls.find(
        (c) => c.target.dataset.tripCardId === 'trip-3',
      )
      expect(reflowAfterDelete?.keyframes).toEqual([
        { transform: 'translate3d(320px, 0px, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ])
    } finally {
      Element.prototype.animate = originalAnimate
      restoreRects()
    }
  })

  it('suppresses FLIP motion and uses 150ms opacity fade under prefers-reduced-motion', async () => {
    stubMatchMedia(true)
    vi.spyOn(api, 'listTrips').mockResolvedValue({
      total: SAMPLE_TRIPS.length,
      items: SAMPLE_TRIPS,
    })

    const animateCalls: Array<{
      target: HTMLElement
      keyframes: Keyframe[]
      options: KeyframeAnimationOptions
    }> = []
    const originalAnimate = Element.prototype.animate
    Element.prototype.animate = function (
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      animateCalls.push({
        target: this as HTMLElement,
        keyframes: Array.isArray(keyframes) ? keyframes : [],
        options: typeof options === 'object' ? options : {},
      })
      return {
        cancel: vi.fn(),
        onfinish: null,
        oncancel: null,
      } as unknown as Animation
    }
    const restoreRects = installThreeColGridRectMock()

    try {
      render(<History active activeUserId={null} onOpenTrip={vi.fn()} />)

      await waitFor(() => {
        expect(screen.getByText('Paris')).toBeTruthy()
      })

      fireEvent.change(
        screen.getByPlaceholderText('Filter by destination...'),
        {
          target: { value: 'Tokyo' },
        },
      )

      expect(
        animateCalls.filter((c) => c.target.dataset.tripCardId),
      ).toHaveLength(0)
      const reducedExit = animateCalls.find(
        (c) => c.target.dataset.exitingTripId === 'trip-2',
      )
      expect(reducedExit?.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }])
      expect(reducedExit?.options).toEqual({
        duration: REDUCED_MOTION_FADE_MS,
        easing: 'ease-out',
        fill: 'forwards',
      })
    } finally {
      Element.prototype.animate = originalAnimate
      restoreRects()
    }
  })
})
