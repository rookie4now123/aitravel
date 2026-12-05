// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Itinerary } from '../../types'
import { MIRO_SPRING_CURVE, REDUCED_MOTION_FADE_MS } from '../../utils/motion'
import DailyItinerarySection from './DailyItinerarySection'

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

const SAMPLE_ITINERARY: Itinerary = {
  trip_id: 'trip-demo-1',
  destination: 'Tokyo',
  destinations: ['Tokyo'],
  summary: 'Four days exploring Tokyo.',
  days: [1, 2, 3, 4].map((dayIndex) => ({
    day_index: dayIndex,
    date: `2026-12-1${dayIndex}`,
    city: 'Tokyo',
    theme: `Day ${dayIndex} Highlights`,
    spots: [
      {
        name: `Spot A ${dayIndex}`,
        description: 'Morning visit',
        image_url: 'https://example.com/spot.jpg',
        estimated_cost: 20,
      },
    ],
    meals: [
      {
        meal_type: 'lunch',
        name: `Lunch ${dayIndex}`,
        estimated_cost: 25,
      },
    ],
    hotel: {
      name: `Hotel ${dayIndex}`,
      estimated_cost: 150,
    },
    transport: [],
    notes: [],
  })),
  estimated_budget: 1200,
  budget_breakdown: {
    transport: 100,
    hotel: 600,
    meals: 200,
    tickets: 100,
    other: 200,
    total: 1200,
  },
  tips: [],
  packing_tips: [],
  intercity_legs: [],
  source_notes: [],
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function installDayRectMock() {
  const originalGetBCR = Element.prototype.getBoundingClientRect
  Element.prototype.getBoundingClientRect = function () {
    const el = this as HTMLElement
    if (el.dataset.dayIndex && el.parentElement) {
      const siblings = Array.from(el.parentElement.children) as HTMLElement[]
      let top = 100
      for (const child of siblings) {
        const isExpanded = Boolean(child.querySelector('[data-day-body]'))
        const height = isExpanded ? 260 : 68
        if (child === el) {
          return {
            x: 0,
            y: top,
            left: 0,
            top,
            right: 700,
            bottom: top + height,
            width: 700,
            height,
            toJSON: () => ({}),
          }
        }
        top += height + 12
      }
    }
    return originalGetBCR.call(this)
  }
  return () => {
    Element.prototype.getBoundingClientRect = originalGetBCR
  }
}

describe('DailyItinerarySection accordion & sibling reflow', () => {
  it('FLIP-glides lower day cards via translateY and staggers spot/meal/hotel blocks when expanding', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })

    const cancelSpy = vi.fn()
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
        cancel: cancelSpy,
        onfinish: null,
        oncancel: null,
      } as unknown as Animation
    }
    const restoreRects = installDayRectMock()

    try {
      const { rerender } = render(
        <DailyItinerarySection
          itinerary={SAMPLE_ITINERARY}
          weatherByCity={{}}
          selectedMapDay="all"
          focusableDays={new Set([1, 2, 3, 4])}
          onFocusDayOnMap={vi.fn()}
        />,
      )

      // Days 1 & 2 start open; clicking Day 3 opens it (+192px), pushing Day 4 down
      fireEvent.click(screen.getByRole('button', { name: /Day 3 Highlights/i }))

      const cardCalls = animateCalls.filter((c) => c.target.dataset.dayIndex)
      expect(cardCalls).toHaveLength(1)
      expect(cardCalls[0].target.dataset.dayIndex).toBe('4')
      expect(cardCalls[0].keyframes).toEqual([
        { transform: 'translate3d(0, -192px, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ])
      expect(cardCalls[0].options).toEqual({
        duration: 250,
        easing: MIRO_SPRING_CURVE,
      })

      const bodyCall = animateCalls.find(
        (c) => c.target.dataset.dayBody === '3',
      )
      expect(bodyCall).toBeDefined()
      expect(bodyCall?.options).toEqual({
        duration: 250,
        easing: MIRO_SPRING_CURVE,
      })

      // Spot, meal, and hotel blocks stagger 25ms apart after ~38% of 250ms (95ms)
      const blockCalls = animateCalls.filter(
        (c) => c.target.dataset.itineraryBlock === 'true',
      )
      expect(blockCalls).toHaveLength(3)
      expect(blockCalls.map((b) => b.options.delay)).toEqual([95, 120, 145])
      expect(blockCalls[0].options.fill).toBe('backwards')

      // Rapidly collapsing Day 3 cancels active animations and FLIPs Day 4 back up (+192px)
      animateCalls.length = 0
      fireEvent.click(screen.getByRole('button', { name: /Day 3 Highlights/i }))
      expect(cancelSpy).toHaveBeenCalled()
      const collapseCalls = animateCalls.filter(
        (c) => c.target.dataset.dayIndex,
      )
      expect(collapseCalls).toHaveLength(1)
      expect(collapseCalls[0].keyframes).toEqual([
        { transform: 'translate3d(0, 192px, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ])

      // Map focus change must NOT trigger accordion FLIP animations
      animateCalls.length = 0
      rerender(
        <DailyItinerarySection
          itinerary={SAMPLE_ITINERARY}
          weatherByCity={{}}
          selectedMapDay={2}
          focusableDays={new Set([1, 2, 3, 4])}
          onFocusDayOnMap={vi.fn()}
        />,
      )
      expect(animateCalls).toHaveLength(0)
    } finally {
      Element.prototype.animate = originalAnimate
      restoreRects()
    }
  })

  it('animates newly opened bodies only when Expand All is clicked and fades in under reduced motion', () => {
    stubMatchMedia(true)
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
    const restoreRects = installDayRectMock()

    try {
      render(
        <DailyItinerarySection
          itinerary={SAMPLE_ITINERARY}
          weatherByCity={{}}
          selectedMapDay="all"
          focusableDays={new Set([1, 2, 3, 4])}
          onFocusDayOnMap={vi.fn()}
        />,
      )

      // Expanding all while Days 1 & 2 are already open should only fade Days 3 & 4 (150ms opacity)
      fireEvent.click(screen.getByRole('button', { name: 'Expand All' }))
      expect(animateCalls).toHaveLength(2)
      expect(animateCalls.map((c) => c.target.dataset.dayBody)).toEqual([
        '3',
        '4',
      ])
      expect(animateCalls[0].keyframes).toEqual([
        { opacity: 0 },
        { opacity: 1 },
      ])
      expect(animateCalls[0].options).toEqual({
        duration: REDUCED_MOTION_FADE_MS,
        easing: 'ease-out',
      })
    } finally {
      Element.prototype.animate = originalAnimate
      restoreRects()
    }
  })
})
