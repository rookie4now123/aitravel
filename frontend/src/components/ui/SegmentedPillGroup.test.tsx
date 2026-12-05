// @vitest-environment jsdom
import { useState } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SegmentedPillGroup, useSegmentedPillItem } from './SegmentedPillGroup'

function makeRect(
  left: number,
  top: number,
  width: number,
  height: number,
): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  }
}

function TestTabs({ initial = 'a' }: { initial?: string }) {
  const [tab, setTab] = useState(initial)
  const items = [
    { id: 'a', label: 'Tab A' },
    { id: 'b', label: 'Tab B' },
    { id: 'c', label: 'Tab C' },
  ]
  return (
    <SegmentedPillGroup value={tab} role="tablist" aria-label="Test tabs">
      {items.map((item) => (
        <TestTabButton
          key={item.id}
          id={item.id}
          label={item.label}
          onSelect={() => setTab(item.id)}
        />
      ))}
    </SegmentedPillGroup>
  )
}

function TestTabButton({
  id,
  label,
  onSelect,
}: {
  id: string
  label: string
  onSelect: () => void
}) {
  const { ref, isActive, fallbackClassName, onPointerDown, onKeyDown } =
    useSegmentedPillItem(id)
  return (
    <button
      ref={ref}
      type="button"
      role="tab"
      aria-selected={isActive}
      className={fallbackClassName}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onClick={onSelect}
    >
      {label}
    </button>
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('SegmentedPillGroup', () => {
  it('animates a single shared pill with transform-only keyframes and supports mid-flight interruption', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )

    const animateCalls: Array<{
      keyframes: Keyframe[]
      options: KeyframeAnimationOptions
    }> = []
    const cancelSpy = vi.fn()

    HTMLElement.prototype.animate = vi.fn(function (
      this: HTMLElement,
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      animateCalls.push({
        keyframes: Array.isArray(keyframes) ? keyframes : [],
        options: typeof options === 'object' ? options : {},
      })
      return {
        cancel: cancelSpy,
        onfinish: null,
      } as unknown as Animation
    })

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (this.getAttribute('role') === 'tablist') {
          return makeRect(0, 0, 300, 40)
        }
        if (this.getAttribute('aria-hidden') === 'true') {
          return makeRect(10, 4, 90, 32)
        }
        const text = this.textContent
        if (text === 'Tab A') {
          return makeRect(4, 4, 90, 32)
        }
        if (text === 'Tab B') {
          return makeRect(100, 4, 95, 32)
        }
        return makeRect(200, 4, 95, 32)
      },
    )

    render(<TestTabs />)

    const tabB = screen.getByRole('tab', { name: 'Tab B' })
    const tabC = screen.getByRole('tab', { name: 'Tab C' })

    fireEvent.click(tabB)
    expect(tabB.getAttribute('aria-selected')).toBe('true')
    expect(animateCalls).toHaveLength(1)
    expect(animateCalls[0].keyframes).toHaveLength(3)
    // Mid-flight peak stretch at offset 0.38 compresses height (~0.85) using transform only
    expect(animateCalls[0].keyframes[1].offset).toBe(0.38)
    expect(String(animateCalls[0].keyframes[1].transform)).toContain('0.85)')

    // Rapid click before animation completes cancels previous animation and starts new one
    fireEvent.click(tabC)
    expect(cancelSpy).toHaveBeenCalledTimes(1)
    expect(animateCalls).toHaveLength(2)
    expect(tabC.getAttribute('aria-selected')).toBe('true')
  })

  it('uses 150ms opacity fade with no transform under prefers-reduced-motion', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((q: string) => ({
        matches: q === '(prefers-reduced-motion: reduce)',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    )

    const animateCalls: Array<{
      keyframes: Keyframe[]
      options: KeyframeAnimationOptions
    }> = []
    HTMLElement.prototype.animate = vi.fn(function (
      this: HTMLElement,
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      animateCalls.push({
        keyframes: Array.isArray(keyframes) ? keyframes : [],
        options: typeof options === 'object' ? options : {},
      })
      return { cancel: vi.fn(), onfinish: null } as unknown as Animation
    })

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (this.getAttribute('role') === 'tablist') {
          return makeRect(0, 0, 300, 40)
        }
        if (this.textContent === 'Tab A') {
          return makeRect(4, 4, 90, 32)
        }
        return makeRect(100, 4, 95, 32)
      },
    )

    render(<TestTabs />)
    fireEvent.click(screen.getByRole('tab', { name: 'Tab B' }))

    expect(animateCalls).toHaveLength(1)
    expect(animateCalls[0].options.duration).toBe(150)
    expect(animateCalls[0].keyframes[0]).toEqual({ opacity: 0.72 })
  })

  it('renders fallback active pill class during SSR and switches to measured floating pill cleanly on mount', () => {
    const ssrHtml = renderToString(
      <SegmentedPillGroup
        value="a"
        role="tablist"
        aria-label="Test SSR tabs"
        pillClassName="bg-[var(--miro-primary)]"
      >
        <TestTabButton id="a" label="Tab A" onSelect={() => {}} />
        <TestTabButton id="b" label="Tab B" onSelect={() => {}} />
      </SegmentedPillGroup>,
    )

    expect(ssrHtml).toContain('data-pill-measured="false"')
    expect(ssrHtml).toContain(
      'aria-selected="true" class="bg-[var(--miro-primary)]"',
    )

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (this.getAttribute('role') === 'tablist') {
          return makeRect(0, 0, 300, 40)
        }
        if (this.textContent === 'Tab A') {
          return makeRect(4, 4, 90, 32)
        }
        return makeRect(100, 4, 95, 32)
      },
    )

    render(<TestTabs />)
    const tablist = screen.getByRole('tablist')
    expect(tablist.getAttribute('data-pill-measured')).toBe('true')
    const tabA = screen.getByRole('tab', { name: 'Tab A' })
    expect(tabA.className).toBe('')
    const pill = tablist.querySelector('[aria-hidden="true"]')
    expect(pill?.className).toContain('opacity-100')
    expect(pill?.className).not.toContain('transition-opacity')
  })
})
