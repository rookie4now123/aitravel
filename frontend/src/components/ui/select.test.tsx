// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MIRO_SPRING_CURVE, REDUCED_MOTION_FADE_MS } from '../../utils/motion'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './select'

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
  if (typeof globalThis.ResizeObserver === 'undefined') {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderDemoSelect() {
  return render(
    <Select defaultValue="auto">
      <SelectTrigger aria-label="Transport mode">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="auto">Auto</SelectItem>
        <SelectItem value="flight">Flight</SelectItem>
        <SelectItem value="train">Train</SelectItem>
      </SelectContent>
    </Select>,
  )
}

describe('SelectContent corner unfold & staggered options', () => {
  it('unfolds panel from Radix trigger origin (220ms desktop) and staggers items 25ms apart while preserving focus return', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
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

    const originalHasPC = HTMLElement.prototype.hasPointerCapture
    const originalReleasePC = HTMLElement.prototype.releasePointerCapture
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.hasPointerCapture = () => false
    HTMLElement.prototype.releasePointerCapture = () => {}
    HTMLElement.prototype.scrollIntoView = () => {}

    try {
      renderDemoSelect()
      const trigger = screen.getByRole('combobox', { name: 'Transport mode' })
      trigger.focus()
      fireEvent.pointerDown(trigger, {
        button: 0,
        ctrlKey: false,
        pointerType: 'mouse',
      })
      if (!document.querySelector("[data-select-content='true']")) {
        fireEvent.click(trigger)
      }
      expect(
        document.querySelector("[data-select-content='true']"),
      ).not.toBeNull()

      const contentCall = animateCalls.find(
        (c) => c.target.dataset.selectContent === 'true',
      )
      expect(contentCall).toBeDefined()
      expect(contentCall?.target.style.transformOrigin).toContain(
        '--radix-select-content-transform-origin',
      )
      expect(contentCall?.options).toEqual({
        duration: 220,
        easing: MIRO_SPRING_CURVE,
      })

      const optionCalls = animateCalls.filter(
        (c) => c.target.dataset.selectOption === 'true',
      )
      expect(optionCalls).toHaveLength(3)
      expect(optionCalls.map((o) => o.options.delay)).toEqual([88, 113, 138])
      expect(optionCalls[0].options.fill).toBe('backwards')

      // Closing via Escape preserves Radix focus return to Trigger
      fireEvent.keyDown(contentCall!.target, { key: 'Escape' })
      expect(document.activeElement).toBe(trigger)
    } finally {
      Element.prototype.animate = originalAnimate
      HTMLElement.prototype.hasPointerCapture = originalHasPC
      HTMLElement.prototype.releasePointerCapture = originalReleasePC
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView
    }
  })

  it('uses 150ms opacity fade with no stagger under prefers-reduced-motion', () => {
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

    const originalHasPC = HTMLElement.prototype.hasPointerCapture
    const originalReleasePC = HTMLElement.prototype.releasePointerCapture
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.hasPointerCapture = () => false
    HTMLElement.prototype.releasePointerCapture = () => {}
    HTMLElement.prototype.scrollIntoView = () => {}

    try {
      renderDemoSelect()
      const trigger = screen.getByRole('combobox', { name: 'Transport mode' })
      trigger.focus()
      fireEvent.pointerDown(trigger, {
        button: 0,
        ctrlKey: false,
        pointerType: 'mouse',
      })
      if (!document.querySelector("[data-select-content='true']")) {
        fireEvent.click(trigger)
      }
      expect(
        document.querySelector("[data-select-content='true']"),
      ).not.toBeNull()

      expect(animateCalls).toHaveLength(1)
      expect(animateCalls[0].target.dataset.selectContent).toBe('true')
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
      HTMLElement.prototype.hasPointerCapture = originalHasPC
      HTMLElement.prototype.releasePointerCapture = originalReleasePC
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView
    }
  })
})
