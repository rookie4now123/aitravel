// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import * as api from '../../services/api'
import type { Itinerary } from '../../types'
import ChatPlanner from './ChatPlanner'

const SAMPLE_ITINERARY: Itinerary = {
  trip_id: 'trip-chat-1',
  destination: 'Tokyo & Kyoto, Japan',
  origin: 'Warsaw',
  destinations: ['Tokyo', 'Kyoto'],
  summary: 'Cultural escape across Tokyo and Kyoto.',
  intercity_legs: [],
  days: [
    {
      day_index: 1,
      date: '2026-06-01',
      city: 'Tokyo',
      theme: 'Arrival',
      spots: [],
      meals: [],
      transport: [],
      notes: [],
    },
    {
      day_index: 2,
      date: '2026-06-02',
      city: 'Kyoto',
      theme: 'Temples',
      spots: [],
      meals: [],
      transport: [],
      notes: [],
    },
  ],
  estimated_budget: 3400,
  budget_breakdown: {
    transport: 800,
    hotel: 1200,
    meals: 600,
    tickets: 500,
    other: 300,
    total: 3400,
  },
  tips: [],
  packing_tips: [],
  source_notes: [],
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ChatPlanner inline Itinerary Ready bar expansion origin', () => {
  it('passes connected bar, badge, title, and meta refs when opening the full board', async () => {
    vi.spyOn(api, 'getChatSession').mockResolvedValue({
      session_id: 'sess-1',
      status: 'itinerary_ready',
      assistant_message: 'Here is your plan!',
      missing_mandatory: [],
      awaiting_optional_preferences: false,
      extracted_slots: {
        origin: 'Warsaw',
        destination: 'Tokyo & Kyoto, Japan',
        destinations: [],
        return_to_origin: false,
        intercity_transport: 'train',
        travelers: 2,
        preferences: [],
        dietary_preferences: [],
      },
      itinerary: SAMPLE_ITINERARY,
      history: [
        {
          role: 'user',
          content: 'Plan Tokyo & Kyoto',
          created_at: '2026-06-01T10:00:00Z',
        },
        {
          role: 'assistant',
          content: 'Your trip is ready!',
          created_at: '2026-06-01T10:00:05Z',
        },
      ],
    })

    const onOpenResult = vi.fn()

    render(
      <ChatPlanner
        activeUserId={null}
        guestMemoryStrings={[]}
        chatSessionId="sess-1"
        latestItinerary={SAMPLE_ITINERARY}
        sseSteps={[]}
        sseStatusText=""
        lastMetrics={null}
        onChatSessionChange={vi.fn()}
        onGenerated={vi.fn()}
        onOpenResult={onOpenResult}
        onUseSlotsInForm={vi.fn()}
        onResetProgress={vi.fn()}
        onProgressEvent={vi.fn()}
        onMetricsReceived={vi.fn()}
        onProgressFinished={vi.fn()}
        onProgressError={vi.fn()}
      />,
    )

    const viewBoardBtn = await waitFor(() =>
      screen.getByRole('button', { name: /View Full Board & Map/i }),
    )

    fireEvent.click(viewBoardBtn)

    expect(onOpenResult).toHaveBeenCalledTimes(1)
    const origin = onOpenResult.mock.calls[0]?.[0]
    expect(origin).toBeDefined()
    expect(origin.barElement).toBeInstanceOf(HTMLElement)
    expect(origin.barElement?.isConnected).toBe(true)
    expect(origin.badgeElement?.textContent?.trim()).toBe('Itinerary Ready')
    expect(origin.titleElement?.textContent?.trim()).toBe(
      'Warsaw → Tokyo & Kyoto, Japan',
    )
    expect(origin.metaElement?.textContent?.trim()).toBe('2 days · Est. $3400')
  })

  it('drops in newly extracted slot chips and FLIPs shifted chips across chat turns', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation(() => ({
        matches: false,
        media: '',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    )
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })

    vi.spyOn(api, 'streamChatWithAgent')
      .mockResolvedValueOnce({
        session_id: 'sess-slots',
        status: 'needs_clarification',
        assistant_message: 'What dates and budget?',
        missing_mandatory: ['dates', 'budget'],
        awaiting_optional_preferences: false,
        extracted_slots: {
          origin: 'Warsaw',
          destination: 'Tokyo',
          destinations: [],
          return_to_origin: true,
          intercity_transport: 'auto',
          preferences: [],
          dietary_preferences: [],
        },
        history: [
          { role: 'user', content: 'Warsaw to Tokyo', created_at: 't1' },
          {
            role: 'assistant',
            content: 'What dates and budget?',
            created_at: 't2',
          },
        ],
      })
      .mockResolvedValueOnce({
        session_id: 'sess-slots',
        status: 'itinerary_ready',
        assistant_message: 'All set!',
        missing_mandatory: ['budget'],
        awaiting_optional_preferences: false,
        extracted_slots: {
          origin: 'Warsaw',
          destination: 'Tokyo',
          destinations: [],
          return_to_origin: true,
          intercity_transport: 'auto',
          start_date: '2026-06-01',
          end_date: '2026-06-05',
          preferences: [],
          dietary_preferences: [],
        },
        history: [
          { role: 'user', content: 'Warsaw to Tokyo', created_at: 't1' },
          {
            role: 'assistant',
            content: 'What dates and budget?',
            created_at: 't2',
          },
          { role: 'user', content: 'June 1 to 5', created_at: 't3' },
          { role: 'assistant', content: 'All set!', created_at: 't4' },
        ],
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

    const originalGetBCR = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function () {
      const el = this as HTMLElement
      if (el.dataset.slotKey && el.parentElement) {
        const idx = Array.from(el.parentElement.children).indexOf(el)
        return new DOMRect(idx * 140, 200, 120, 28)
      }
      return originalGetBCR.call(this)
    }

    try {
      render(
        <ChatPlanner
          activeUserId={null}
          guestMemoryStrings={[]}
          chatSessionId={null}
          latestItinerary={null}
          sseSteps={[]}
          sseStatusText=""
          lastMetrics={null}
          onChatSessionChange={vi.fn()}
          onGenerated={vi.fn()}
          onOpenResult={vi.fn()}
          onUseSlotsInForm={vi.fn()}
          onResetProgress={vi.fn()}
          onProgressEvent={vi.fn()}
          onMetricsReceived={vi.fn()}
          onProgressFinished={vi.fn()}
          onProgressError={vi.fn()}
        />,
      )

      const input = screen.getByPlaceholderText(/2 weeks from Warsaw/i)
      fireEvent.change(input, { target: { value: 'Warsaw to Tokyo' } })
      expect(animateCalls).toHaveLength(0)

      fireEvent.click(screen.getByRole('button', { name: 'Send' }))

      await waitFor(() => {
        expect(screen.getByText('✓ Origin: Warsaw')).toBeTruthy()
      })

      // Turn 1: all extracted slot chips drop into place
      expect(animateCalls.length).toBeGreaterThanOrEqual(4)
      expect(animateCalls[0].keyframes).toEqual([
        { opacity: 0, transform: 'translate3d(0, -10px, 0) scale(0.96)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      ])
      expect(animateCalls[0].options).toEqual({
        duration: 200,
        easing: 'ease-in-out',
      })

      // Turn 2: adding "dates" pushes "trip_direction" right (+140px), while "dates" drops in
      animateCalls.length = 0
      fireEvent.change(input, { target: { value: 'June 1 to 5' } })
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))

      await waitFor(() => {
        expect(
          screen.getByText('✓ Dates: 2026-06-01 → 2026-06-05'),
        ).toBeTruthy()
      })

      const datesEnter = animateCalls.find(
        (c) => c.target.dataset.slotKey === 'dates',
      )
      const directionFlip = animateCalls.find(
        (c) => c.target.dataset.slotKey === 'trip_direction',
      )
      expect(datesEnter?.keyframes).toEqual([
        { opacity: 0, transform: 'translate3d(0, -10px, 0) scale(0.96)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      ])
      expect(directionFlip?.keyframes).toEqual([
        { transform: 'translate3d(-140px, 0, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ])
    } finally {
      Element.prototype.animate = originalAnimate
      Element.prototype.getBoundingClientRect = originalGetBCR
    }
  })
})
