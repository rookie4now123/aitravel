// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SseStepItem } from '../components/plan/SseProgressPanel'
import type { Itinerary } from '../types'
import GeneratingView, {
  computeGenerationProgress,
  isGenerationProgressStage,
} from './GeneratingView'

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
  trip_id: 'trip-gen-1',
  destination: 'Miami & Los Angeles',
  origin: 'Warsaw',
  destinations: ['Miami', 'Los Angeles'],
  summary: '8-day US coast-to-coast escape.',
  intercity_legs: [],
  days: [
    {
      day_index: 1,
      date: '2026-12-20',
      city: 'Miami',
      theme: 'South Beach Arrival',
      spots: [],
      meals: [],
      transport: [],
      notes: [],
    },
  ],
  estimated_budget: 4800,
  budget_breakdown: {
    transport: 1400,
    hotel: 1800,
    meals: 900,
    tickets: 400,
    other: 300,
    total: 4800,
  },
  tips: [],
  packing_tips: [],
  source_notes: [],
}

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('GeneratingView progress bar & single-line step-by-step replacement', () => {
  it('classifies generation stages vs intake clarification accurately', () => {
    expect(isGenerationProgressStage('intake')).toBe(false)
    expect(isGenerationProgressStage('agent_start')).toBe(true)
    expect(isGenerationProgressStage('tool_start')).toBe(true)
    expect(isGenerationProgressStage('tool_end')).toBe(true)
    expect(isGenerationProgressStage('drafting')).toBe(true)
    expect(isGenerationProgressStage('critic_start')).toBe(true)
    expect(isGenerationProgressStage('critic_result')).toBe(true)
    expect(isGenerationProgressStage('editing')).toBe(true)

    const p1 = computeGenerationProgress(
      [
        {
          id: '1',
          stage: 'intake',
          message: 'Understanding...',
          status: 'done',
        },
      ],
      false,
    )
    const p2 = computeGenerationProgress(
      [
        {
          id: '1',
          stage: 'intake',
          message: 'Understanding...',
          status: 'done',
        },
        {
          id: '2',
          stage: 'agent_start',
          message: 'Starting...',
          status: 'done',
        },
        {
          id: '3',
          stage: 'drafting',
          message: 'Drafting...',
          status: 'running',
        },
      ],
      false,
    )
    const p3 = computeGenerationProgress([], true)

    expect(p1.percent).toBeLessThan(p2.percent)
    expect(p3.percent).toBe(100)
  })

  it('displays only one single-line step at a time, replaces it sequentially, reaches 100%, and jumps automatically', () => {
    vi.useFakeTimers()
    stubMatchMedia(false)

    const steps: SseStepItem[] = [
      {
        id: 's1',
        stage: 'intake',
        message: 'Understanding your travel request...',
        status: 'done',
      },
      {
        id: 's2',
        stage: 'agent_start',
        message: 'Starting AI travel planner for Warsaw → Miami (8 days)...',
        status: 'done',
      },
      {
        id: 's3',
        stage: 'tool_start',
        tool: 'plan_intercity_route',
        message:
          'Planning inter-city transport (Warsaw → Miami) completed (1156 ms).',
        status: 'done',
        durationMs: 1156,
      },
      {
        id: 's4',
        stage: 'critic_result',
        message: 'Quality Critic passed (weather=5/5, budget=5/5).',
        status: 'done',
      },
    ]

    const onCompleteJump = vi.fn()

    const { container, rerender } = render(
      <GeneratingView
        steps={steps}
        statusText="Streaming live SSE agent progress..."
        metrics={null}
        completedItinerary={null}
        errorMessage={null}
        onBackToChat={vi.fn()}
        onCompleteJump={onCompleteJump}
      />,
    )

    const getVisibleStepIds = () =>
      Array.from(container.querySelectorAll('[data-sse-step-id]')).map((el) =>
        el.getAttribute('data-sse-step-id'),
      )

    // Initially ONLY step 1 is shown (single-line slot) and gliding plane indicator matches 14%
    expect(getVisibleStepIds()).toEqual(['s1'])
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe(
      '14',
    )
    expect(
      container
        .querySelector('[data-plane-progress-indicator]')
        ?.getAttribute('style'),
    ).toContain('left: 14%')

    // Advance one tick -> s1 disappears and ONLY s2 is shown
    act(() => {
      vi.advanceTimersByTime(520)
    })
    expect(getVisibleStepIds()).toEqual(['s2'])

    // Mark itinerary completed while s3 & s4 remain -> must still cycle one by one before jumping
    rerender(
      <GeneratingView
        steps={steps}
        statusText="Completed in 2.5s"
        metrics={null}
        completedItinerary={SAMPLE_ITINERARY}
        errorMessage={null}
        onBackToChat={vi.fn()}
        onCompleteJump={onCompleteJump}
      />,
    )
    expect(onCompleteJump).not.toHaveBeenCalled()

    // s2 disappears and ONLY s3 is shown
    act(() => {
      vi.advanceTimersByTime(240)
    })
    expect(getVisibleStepIds()).toEqual(['s3'])
    expect(onCompleteJump).not.toHaveBeenCalled()

    // s3 disappears and ONLY s4 is shown -> progress hits 100%
    act(() => {
      vi.advanceTimersByTime(240)
    })
    expect(getVisibleStepIds()).toEqual(['s4'])
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe(
      '100',
    )
    expect(onCompleteJump).not.toHaveBeenCalled()

    // After completion pause -> automatically jumps to Trip Board
    act(() => {
      vi.advanceTimersByTime(700)
    })
    expect(onCompleteJump).toHaveBeenCalledTimes(1)
    expect(onCompleteJump).toHaveBeenCalledWith(SAMPLE_ITINERARY)
  })

  it('does not render a Stop button next to Streaming live SSE agent progress and supports returning to chat on error', () => {
    const onBackToChat = vi.fn()

    const { rerender } = render(
      <GeneratingView
        steps={[
          {
            id: 's1',
            stage: 'agent_start',
            message: 'Starting AI travel planner...',
            status: 'running',
          },
        ]}
        statusText="Streaming live SSE agent progress..."
        metrics={null}
        completedItinerary={null}
        errorMessage={null}
        onBackToChat={onBackToChat}
        onCompleteJump={vi.fn()}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()

    rerender(
      <GeneratingView
        steps={[
          {
            id: 's1',
            stage: 'agent_start',
            message: 'Starting AI travel planner...',
            status: 'warn',
          },
        ]}
        statusText="Backend error"
        metrics={null}
        completedItinerary={null}
        errorMessage="Backend error"
        onBackToChat={onBackToChat}
        onCompleteJump={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Back to AI Chat' }))
    expect(onBackToChat).toHaveBeenCalledTimes(1)
  })
})
