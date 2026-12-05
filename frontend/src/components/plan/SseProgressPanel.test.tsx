// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { REDUCED_MOTION_FADE_MS } from '../../utils/motion'
import SseProgressPanel from './SseProgressPanel'
import type { SseStepItem } from './SseProgressPanel'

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

function installSseRectMock() {
  const originalGetBCR = Element.prototype.getBoundingClientRect
  Element.prototype.getBoundingClientRect = function () {
    const el = this as HTMLElement
    if (el.dataset.sseStepId && el.parentElement) {
      const siblings = Array.from(el.parentElement.children) as HTMLElement[]
      let top = 100
      for (const child of siblings) {
        const height = child.textContent.includes('wrapped detail') ? 64 : 36
        if (child === el) {
          return new DOMRect(0, top, 480, height)
        }
        top += height + 6
      }
    }
    return originalGetBCR.call(this)
  }
  return () => {
    Element.prototype.getBoundingClientRect = originalGetBCR
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('SseProgressPanel live step drop-in & FLIP reflow', () => {
  it('drops new SSE steps in, FLIPs shifted neighbors on in-place height changes, and cancels mid-flight animations on rapid chunks', () => {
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
    const restoreRects = installSseRectMock()

    try {
      const { rerender } = render(
        <SseProgressPanel
          isRunning
          steps={[]}
          statusText="Streaming live SSE agent progress..."
          metrics={null}
        />,
      )
      expect(animateCalls).toHaveLength(0)

      // Chunk 1: step-1 drops in
      const step1: SseStepItem = {
        id: 'step-1',
        stage: 'tool_start',
        tool: 'fetch_weather_forecast',
        message: 'Checking weather',
        status: 'running',
      }
      rerender(
        <SseProgressPanel
          isRunning
          steps={[step1]}
          statusText="Streaming live SSE agent progress..."
          metrics={null}
        />,
      )
      expect(animateCalls).toHaveLength(1)
      expect(animateCalls[0].target.dataset.sseStepId).toBe('step-1')
      expect(animateCalls[0].keyframes).toEqual([
        { opacity: 0, transform: 'translate3d(0, -10px, 0) scale(0.96)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      ])
      expect(animateCalls[0].options).toEqual({
        duration: 200,
        easing: 'ease-in-out',
      })

      // Chunk 2 arrives rapidly: cancels step-1 animation cleanly and drops step-2 in
      animateCalls.length = 0
      const step2: SseStepItem = {
        id: 'step-2',
        stage: 'tool_start',
        tool: 'search_places',
        message: 'Searching venues',
        status: 'running',
      }
      rerender(
        <SseProgressPanel
          isRunning
          steps={[step1, step2]}
          statusText="Streaming live SSE agent progress..."
          metrics={null}
        />,
      )
      expect(cancelSpy).toHaveBeenCalledTimes(1)
      expect(animateCalls).toHaveLength(1)
      expect(animateCalls[0].target.dataset.sseStepId).toBe('step-2')

      // Chunk 3: step-1 completes with wrapped detail (+28px height), pushing step-2 down
      animateCalls.length = 0
      rerender(
        <SseProgressPanel
          isRunning
          steps={[
            {
              ...step1,
              status: 'done',
              message: 'Weather fetched wrapped detail',
              durationMs: 140,
            },
            step2,
          ]}
          statusText="Streaming live SSE agent progress..."
          metrics={null}
        />,
      )
      expect(animateCalls).toHaveLength(1)
      expect(animateCalls[0].target.dataset.sseStepId).toBe('step-2')
      expect(animateCalls[0].keyframes).toEqual([
        { transform: 'translate3d(0, -28px, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ])
      expect(animateCalls[0].options).toEqual({
        duration: 200,
        easing: 'ease-in-out',
      })
    } finally {
      Element.prototype.animate = originalAnimate
      restoreRects()
    }
  })

  it('uses 280ms on mobile and 150ms opacity fade under prefers-reduced-motion', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 390,
      configurable: true,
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
    const restoreRects = installSseRectMock()

    try {
      const { rerender } = render(
        <SseProgressPanel
          isRunning
          steps={[]}
          statusText="Streaming..."
          metrics={null}
        />,
      )
      rerender(
        <SseProgressPanel
          isRunning
          steps={[
            {
              id: 'm-1',
              stage: 'planning',
              message: 'Drafting itinerary',
              status: 'running',
            },
          ]}
          statusText="Streaming..."
          metrics={null}
        />,
      )
      expect(animateCalls[0].options).toEqual({
        duration: 280,
        easing: 'ease-in-out',
      })

      // Reduced motion falls back to 150ms opacity fade
      stubMatchMedia(true)
      animateCalls.length = 0
      rerender(
        <SseProgressPanel
          isRunning
          steps={[
            {
              id: 'm-1',
              stage: 'planning',
              message: 'Drafting itinerary',
              status: 'done',
            },
            {
              id: 'm-2',
              stage: 'critic_result',
              message: 'Critic approved',
              status: 'done',
            },
          ]}
          statusText="Completed"
          metrics={null}
        />,
      )
      expect(animateCalls).toHaveLength(1)
      expect(animateCalls[0].target.dataset.sseStepId).toBe('m-2')
      expect(animateCalls[0].keyframes).toEqual([
        { opacity: 0.72 },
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
