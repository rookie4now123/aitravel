// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MIRO_SPRING_CURVE, REDUCED_MOTION_FADE_MS } from '../../utils/motion'
import AppHeader from './AppHeader'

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

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderHeader() {
  return render(
    <AppHeader
      currentView="home"
      hasTrip={false}
      activeUserId={null}
      activeMemCount={0}
      themeMode="auto"
      onChangeThemeMode={vi.fn()}
      onShowHome={vi.fn()}
      onShowResult={vi.fn()}
      onShowHistory={vi.fn()}
      onShowMemory={vi.fn()}
    />,
  )
}

describe('AppHeader mobile drawer corner unfold', () => {
  it('unfolds opaque drawer from trigger corner (360ms) with 25ms staggered items and interrupts close cleanly', () => {
    vi.useFakeTimers()
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 390,
      configurable: true,
    })

    const animateCalls: Array<{
      target: HTMLElement
      keyframes: Keyframe[]
      options: KeyframeAnimationOptions
      handle: {
        cancel: ReturnType<typeof vi.fn>
        onfinish: (() => void) | null
        oncancel: (() => void) | null
      }
    }> = []
    const originalAnimate = Element.prototype.animate
    Element.prototype.animate = function (
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      const handle = {
        cancel: vi.fn(),
        onfinish: null as (() => void) | null,
        oncancel: null as (() => void) | null,
      }
      animateCalls.push({
        target: this as HTMLElement,
        keyframes: Array.isArray(keyframes) ? keyframes : [],
        options: typeof options === 'object' ? options : {},
        handle,
      })
      return handle as unknown as Animation
    }

    const originalGetBCR = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function () {
      const el = this as HTMLElement
      if (el.id === 'mobile-nav-drawer') {
        return {
          x: 0,
          y: 100,
          left: 0,
          top: 100,
          right: 390,
          bottom: 320,
          width: 390,
          height: 220,
          toJSON: () => ({}),
        }
      }
      if (el.getAttribute('aria-controls') === 'mobile-nav-drawer') {
        return {
          x: 334,
          y: 52,
          left: 334,
          top: 52,
          right: 374,
          bottom: 92,
          width: 40,
          height: 40,
          toJSON: () => ({}),
        }
      }
      return originalGetBCR.call(this)
    }

    try {
      renderHeader()
      const trigger = screen.getByRole('button', { name: 'Open menu' })
      fireEvent.click(trigger)

      const drawerCall = animateCalls.find(
        (c) => c.target.id === 'mobile-nav-drawer',
      )
      expect(drawerCall).toBeDefined()
      expect(drawerCall?.target.style.transformOrigin).toBe('354px 0px')
      expect(drawerCall?.keyframes).toEqual([
        { transform: 'translate3d(0, -8px, 0) scale(0.94, 0.78)' },
        { transform: 'translate3d(0, 0, 0) scale(1, 1)' },
      ])
      expect(drawerCall?.options).toEqual({
        duration: 360,
        easing: MIRO_SPRING_CURVE,
      })

      const itemCalls = animateCalls.filter(
        (c) => c.target.dataset.drawerItem === 'true',
      )
      expect(itemCalls.length).toBe(4)
      expect(itemCalls.map((c) => c.options.delay)).toEqual([
        144, 169, 194, 219,
      ])
      expect(itemCalls[0].options.fill).toBe('backwards')

      // Closing triggers reverse animation and unmounts cleanly once finished
      animateCalls.length = 0
      fireEvent.click(screen.getByRole('button', { name: 'Close menu' }))
      const closeCall = animateCalls.find(
        (c) => c.target.id === 'mobile-nav-drawer',
      )
      expect(closeCall?.target.dataset.drawerState).toBe('closed')

      act(() => {
        vi.advanceTimersByTime(320)
      })
      expect(document.getElementById('mobile-nav-drawer')).toBeNull()
    } finally {
      Element.prototype.animate = originalAnimate
      Element.prototype.getBoundingClientRect = originalGetBCR
    }
  })

  it('uses 150ms opacity-only fade without stagger under prefers-reduced-motion', () => {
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

    try {
      renderHeader()
      fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))

      expect(animateCalls).toHaveLength(1)
      expect(animateCalls[0].target.id).toBe('mobile-nav-drawer')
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
    }
  })

  it('omits the top promo strip and renders the mobile menu as an overlay that closes on outside pointerdown', () => {
    stubMatchMedia(true)
    renderHeader()

    expect(
      screen.queryByText(/Plan multi-city trips visually with 5 live tools/i),
    ).toBeNull()
    expect(screen.queryByText('AI WORKSPACE')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    const drawer = document.getElementById('mobile-nav-drawer')
    expect(drawer).not.toBeNull()
    expect(drawer?.className).toContain('absolute')
    expect(drawer?.getAttribute('data-drawer-state')).toBe('open')

    fireEvent.pointerDown(document.body)
    expect(drawer?.getAttribute('data-drawer-state')).toBe('closed')
  })
})

describe('AppHeader compact theme & language pill dropdowns', () => {
  it('replaces the wide desktop 3-button theme bar with a compact dropdown, supports theme selection + Escape/outside close, and separates nav from right actions', () => {
    const onChangeThemeMode = vi.fn()
    render(
      <AppHeader
        currentView="memory"
        hasTrip={true}
        tripLabel="Warsaw → Miami → Los Angeles"
        activeUserId={null}
        activeMemCount={0}
        themeMode="light"
        onChangeThemeMode={onChangeThemeMode}
        onShowHome={vi.fn()}
        onShowResult={vi.fn()}
        onShowHistory={vi.fn()}
        onShowMemory={vi.fn()}
      />,
    )

    // Desktop nav uses scrollable min-w-0 flex-1 while right controls are shrink-0
    const desktopNav = screen.getByRole('navigation', {
      name: 'Primary navigation',
    })
    expect(desktopNav.className).toContain('min-w-0')
    expect(desktopNav.className).toContain('overflow-x-auto')

    // Desktop Appearance pill trigger replaces the 3-button segmented bar
    expect(screen.queryByRole('group', { name: 'Theme mode' })).toBeNull()
    const themeTrigger = screen.getByRole('button', { name: 'Appearance' })
    expect(themeTrigger.textContent).toContain('Light')

    fireEvent.click(themeTrigger)
    const themeListbox = screen.getByRole('listbox', { name: 'Appearance' })
    expect(themeListbox.className).toContain('right-0')
    fireEvent.click(screen.getByRole('option', { name: /Dark/i }))
    expect(onChangeThemeMode).toHaveBeenCalledWith('dark')
    expect(screen.queryByRole('listbox', { name: 'Appearance' })).toBeNull()

    // Re-open and verify Escape closes dropdown
    fireEvent.click(themeTrigger)
    expect(screen.getByRole('listbox', { name: 'Appearance' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('listbox', { name: 'Appearance' })).toBeNull()

    // Language dropdown opens & closes on outside pointerdown
    const langTrigger = screen.getByRole('button', { name: 'Language' })
    fireEvent.click(langTrigger)
    expect(screen.getByRole('listbox', { name: 'Language' })).toBeTruthy()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('listbox', { name: 'Language' })).toBeNull()
  })
})
