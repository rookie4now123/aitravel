// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ACCORDION_STAGGER_MS,
  buildGridReflowKeyframes,
  cancelActiveCardTransition,
  getAccordionTransitionTiming,
  getCardExpansionTiming,
  getCompactReflowTiming,
  getGridReflowTiming,
  getListReflowTiming,
  getMiniBarExpansionTiming,
  getPanelUnfoldTiming,
  getTabTransitionTiming,
  GRID_REFLOW_STAGGER_MS,
  MIRO_SPRING_CURVE,
  PANEL_STAGGER_MS,
  REDUCED_MOTION_FADE_MS,
  runCardExpansionTransition,
  runDirectionalPaneTransition,
  runMiniBarExpansionTransition,
} from './motion'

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
  cancelActiveCardTransition()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete document.documentElement.dataset.vtScope
  delete (document as unknown as Record<string, unknown>).startViewTransition
})

describe('Tab transition timing & pane transition orchestration', () => {
  it('computes desktop (2/3 of mobile) and mobile timings with Miro curve', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })

    const desktopPointer = getTabTransitionTiming('pointer')
    expect(desktopPointer.pillDurationMs).toBe(280)
    expect(desktopPointer.easing).toBe(MIRO_SPRING_CURVE)
    expect(desktopPointer.reduced).toBe(false)

    const desktopKeyboard = getTabTransitionTiming('keyboard')
    expect(desktopKeyboard.pillDurationMs).toBe(210)

    Object.defineProperty(window, 'innerWidth', {
      value: 390,
      configurable: true,
    })
    const mobile = getTabTransitionTiming('pointer')
    expect(mobile.pillDurationMs).toBe(420)
    expect(mobile.paneDurationMs).toBe(400)
  })

  it('collapses durations to 150ms fade under prefers-reduced-motion', () => {
    stubMatchMedia(true)
    const timing = getTabTransitionTiming('pointer')
    expect(timing.reduced).toBe(true)
    expect(timing.pillDurationMs).toBe(REDUCED_MOTION_FADE_MS)
    expect(timing.paneDurationMs).toBe(REDUCED_MOTION_FADE_MS)
  })

  it('updates state synchronously and animates pane on GPU transform and opacity', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })
    const update = vi.fn()
    const cancel = vi.fn()
    const pane = document.createElement('div')
    const animate = vi.fn().mockReturnValue({
      cancel,
      onfinish: null,
      oncancel: null,
    })
    pane.animate = animate

    runDirectionalPaneTransition({
      direction: 1,
      target: 'subtab',
      paneElement: pane,
      update,
    })

    expect(update).toHaveBeenCalledTimes(1)
    expect(
      document.documentElement.style.getPropertyValue('--miro-vt-dir'),
    ).toBe('1')
    expect(animate).toHaveBeenCalledTimes(1)
    expect(animate.mock.calls[0][0]).toEqual([
      { opacity: 0, transform: 'translate3d(20px, 0, 0)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    ])
    expect(animate.mock.calls[0][1]).toEqual({
      duration: 265,
      easing: MIRO_SPRING_CURVE,
    })

    // Interrupting mid-flight cancels the active animation cleanly
    runDirectionalPaneTransition({
      direction: -1,
      target: 'subtab',
      paneElement: pane,
      update,
    })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(animate.mock.calls[1][0]).toEqual([
      { opacity: 0, transform: 'translate3d(-20px, 0, 0)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    ])
  })

  it('uses opacity-only fade under prefers-reduced-motion or neutral direction', () => {
    stubMatchMedia(true)
    const update = vi.fn()
    const pane = document.createElement('div')
    const animate = vi.fn().mockReturnValue({
      cancel: vi.fn(),
      onfinish: null,
      oncancel: null,
    })
    pane.animate = animate

    runDirectionalPaneTransition({
      direction: 1,
      target: 'view',
      paneElement: pane,
      update,
    })

    expect(update).toHaveBeenCalledTimes(1)
    expect(animate).toHaveBeenCalledWith([{ opacity: 0.72 }, { opacity: 1 }], {
      duration: REDUCED_MOTION_FADE_MS,
      easing: 'ease-out',
    })
  })

  it('computes desktop (340ms), mobile (500ms), and reduced-motion (150ms) card expansion timings', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })
    expect(getCardExpansionTiming()).toEqual({
      durationMs: 340,
      easing: MIRO_SPRING_CURVE,
      reduced: false,
    })

    Object.defineProperty(window, 'innerWidth', {
      value: 390,
      configurable: true,
    })
    expect(getCardExpansionTiming()).toEqual({
      durationMs: 500,
      easing: MIRO_SPRING_CURVE,
      reduced: false,
    })

    stubMatchMedia(true)
    expect(getCardExpansionTiming()).toEqual({
      durationMs: REDUCED_MOTION_FADE_MS,
      easing: 'ease-out',
      reduced: true,
    })
  })

  it('computes desktop (220ms), mobile (320ms), and reduced-motion (150ms) list reflow timings', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })
    expect(getListReflowTiming()).toEqual({
      durationMs: 220,
      easing: 'ease-in-out',
      reduced: false,
    })

    Object.defineProperty(window, 'innerWidth', {
      value: 390,
      configurable: true,
    })
    expect(getListReflowTiming()).toEqual({
      durationMs: 320,
      easing: 'ease-in-out',
      reduced: false,
    })

    stubMatchMedia(true)
    expect(getListReflowTiming()).toEqual({
      durationMs: REDUCED_MOTION_FADE_MS,
      easing: 'ease-out',
      reduced: true,
    })
  })

  it('computes desktop (200ms), mobile (280ms), and reduced-motion (150ms) compact reflow timings', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })
    expect(getCompactReflowTiming()).toEqual({
      durationMs: 200,
      easing: 'ease-in-out',
      reduced: false,
    })

    Object.defineProperty(window, 'innerWidth', {
      value: 390,
      configurable: true,
    })
    expect(getCompactReflowTiming()).toEqual({
      durationMs: 280,
      easing: 'ease-in-out',
      reduced: false,
    })

    stubMatchMedia(true)
    expect(getCompactReflowTiming()).toEqual({
      durationMs: REDUCED_MOTION_FADE_MS,
      easing: 'ease-out',
      reduced: true,
    })
  })

  it('computes desktop (250ms), mobile (380ms), and reduced-motion (150ms) accordion timings', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })
    expect(getAccordionTransitionTiming()).toEqual({
      durationMs: 250,
      staggerMs: ACCORDION_STAGGER_MS,
      easing: MIRO_SPRING_CURVE,
      reduced: false,
    })

    Object.defineProperty(window, 'innerWidth', {
      value: 390,
      configurable: true,
    })
    expect(getAccordionTransitionTiming()).toEqual({
      durationMs: 380,
      staggerMs: ACCORDION_STAGGER_MS,
      easing: MIRO_SPRING_CURVE,
      reduced: false,
    })

    stubMatchMedia(true)
    expect(getAccordionTransitionTiming()).toEqual({
      durationMs: REDUCED_MOTION_FADE_MS,
      staggerMs: 0,
      easing: 'ease-out',
      reduced: true,
    })
  })

  it('computes desktop (240ms), mobile (350ms), and reduced-motion grid reflow timings', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })
    expect(getGridReflowTiming()).toEqual({
      durationMs: 240,
      exitDurationMs: 72,
      staggerMs: GRID_REFLOW_STAGGER_MS,
      easing: 'ease-in-out',
      reduced: false,
    })

    Object.defineProperty(window, 'innerWidth', {
      value: 390,
      configurable: true,
    })
    expect(getGridReflowTiming()).toEqual({
      durationMs: 350,
      exitDurationMs: 105,
      staggerMs: GRID_REFLOW_STAGGER_MS,
      easing: 'ease-in-out',
      reduced: false,
    })

    stubMatchMedia(true)
    expect(getGridReflowTiming()).toEqual({
      durationMs: REDUCED_MOTION_FADE_MS,
      exitDurationMs: REDUCED_MOTION_FADE_MS,
      staggerMs: 0,
      easing: 'ease-out',
      reduced: true,
    })
  })

  it('avoids diagonal grid cutting on cross-row wraps while gliding directly within rows/columns', () => {
    // Same row slide left
    expect(
      buildGridReflowKeyframes(
        { left: 400, top: 100, width: 300, height: 200 },
        { left: 100, top: 100, width: 300, height: 200 },
      ),
    ).toEqual([
      { transform: 'translate3d(300px, 0px, 0)' },
      { transform: 'translate3d(0, 0, 0)' },
    ])

    // Same column vertical shift
    expect(
      buildGridReflowKeyframes(
        { left: 100, top: 320, width: 300, height: 200 },
        { left: 100, top: 100, width: 300, height: 200 },
      ),
    ).toEqual([
      { transform: 'translate3d(0px, 220px, 0)' },
      { transform: 'translate3d(0, 0, 0)' },
    ])

    // Wrapping UP from Row 1 left edge (0, 320) to Row 0 right end (600, 100)
    const wrapUp = buildGridReflowKeyframes(
      { left: 0, top: 320, width: 300, height: 200 },
      { left: 600, top: 100, width: 300, height: 200 },
    )
    expect(wrapUp).toEqual([
      { opacity: 1, transform: 'translate3d(-600px, 220px, 0)' },
      { opacity: 0, offset: 0.44, transform: 'translate3d(-696px, 220px, 0)' },
      { opacity: 0, offset: 0.56, transform: 'translate3d(96px, 0, 0)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    ])

    // Wrapping DOWN from Row 0 right end (600, 100) to Row 1 left edge (0, 320)
    const wrapDown = buildGridReflowKeyframes(
      { left: 600, top: 100, width: 300, height: 200 },
      { left: 0, top: 320, width: 300, height: 200 },
    )
    expect(wrapDown).toEqual([
      { opacity: 1, transform: 'translate3d(600px, -220px, 0)' },
      { opacity: 0, offset: 0.44, transform: 'translate3d(696px, -220px, 0)' },
      { opacity: 0, offset: 0.56, transform: 'translate3d(-96px, 0, 0)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    ])
  })

  it('computes drawer (360ms), select (220ms desktop / 330ms mobile), and reduced-motion (150ms) panel unfold timings', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })
    expect(getPanelUnfoldTiming('drawer')).toEqual({
      durationMs: 360,
      staggerMs: PANEL_STAGGER_MS,
      easing: MIRO_SPRING_CURVE,
      reduced: false,
    })
    expect(getPanelUnfoldTiming('select')).toEqual({
      durationMs: 220,
      staggerMs: PANEL_STAGGER_MS,
      easing: MIRO_SPRING_CURVE,
      reduced: false,
    })

    Object.defineProperty(window, 'innerWidth', {
      value: 390,
      configurable: true,
    })
    expect(getPanelUnfoldTiming('select')).toEqual({
      durationMs: 330,
      staggerMs: PANEL_STAGGER_MS,
      easing: MIRO_SPRING_CURVE,
      reduced: false,
    })

    stubMatchMedia(true)
    expect(getPanelUnfoldTiming('drawer')).toEqual({
      durationMs: REDUCED_MOTION_FADE_MS,
      staggerMs: 0,
      easing: 'ease-out',
      reduced: true,
    })
    expect(getPanelUnfoldTiming('select')).toEqual({
      durationMs: REDUCED_MOTION_FADE_MS,
      staggerMs: 0,
      easing: 'ease-out',
      reduced: true,
    })
  })

  it('uses View Transitions API scoped to card expansion and cleans up on finish or cancel', async () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })

    const card = document.createElement('div')
    const accent = document.createElement('div')
    const title = document.createElement('span')
    document.body.appendChild(card)
    card.appendChild(accent)
    card.appendChild(title)

    let resolveVt!: () => void
    const finished = new Promise<void>((res) => {
      resolveVt = res
    })
    const skipTransition = vi.fn()
    let seenScopeDuringUpdate: string | undefined
    let seenCardMarkerBeforeUpdate = false

    const startViewTransition = vi.fn((cb: () => void) => {
      seenScopeDuringUpdate = document.documentElement.dataset.vtScope
      seenCardMarkerBeforeUpdate = card.dataset.vtCard === 'true'
      cb()
      return { finished, skipTransition }
    })

    Object.defineProperty(document, 'startViewTransition', {
      value: startViewTransition,
      configurable: true,
    })

    const update = vi.fn()
    runCardExpansionTransition({
      origin: {
        cardElement: card,
        accentElement: accent,
        titleElement: title,
      },
      update,
    })

    expect(startViewTransition).toHaveBeenCalledTimes(1)
    expect(seenScopeDuringUpdate).toBe('card')
    expect(seenCardMarkerBeforeUpdate).toBe(true)
    expect(card.dataset.vtCard).toBeUndefined()
    expect(accent.dataset.vtAccent).toBeUndefined()
    expect(title.dataset.vtTitle).toBeUndefined()
    expect(update).toHaveBeenCalledTimes(1)

    resolveVt()
    await finished
    await Promise.resolve()
    await Promise.resolve()
    expect(document.documentElement.dataset.vtScope).toBeUndefined()

    // Verify interruption cleanup when aborted mid-flight
    let resolveSecond!: () => void
    const secondFinished = new Promise<void>((res) => {
      resolveSecond = res
    })
    const secondSkip = vi.fn()
    startViewTransition.mockImplementationOnce((cb: () => void) => {
      cb()
      return { finished: secondFinished, skipTransition: secondSkip }
    })

    runCardExpansionTransition({
      origin: { cardElement: card, accentElement: accent, titleElement: title },
      update,
    })
    expect(document.documentElement.dataset.vtScope).toBe('card')

    cancelActiveCardTransition()
    expect(secondSkip).toHaveBeenCalledTimes(1)
    expect(document.documentElement.dataset.vtScope).toBeUndefined()
    resolveSecond()
    card.remove()
  })

  it('falls back to direct opacity fade under prefers-reduced-motion during card expansion', () => {
    stubMatchMedia(true)
    const startViewTransition = vi.fn()
    Object.defineProperty(document, 'startViewTransition', {
      value: startViewTransition,
      configurable: true,
    })

    const card = document.createElement('div')
    document.body.appendChild(card)
    const pane = document.createElement('div')
    const animate = vi.fn().mockReturnValue({
      cancel: vi.fn(),
      onfinish: null,
      oncancel: null,
    })
    pane.animate = animate
    const update = vi.fn()

    runCardExpansionTransition({
      origin: { cardElement: card },
      paneElement: pane,
      update,
    })

    expect(startViewTransition).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledTimes(1)
    expect(animate).toHaveBeenCalledWith([{ opacity: 0.72 }, { opacity: 1 }], {
      duration: REDUCED_MOTION_FADE_MS,
      easing: 'ease-out',
    })
    card.remove()
  })

  it('resets window scroll to top immediately when resetScroll is enabled', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'scrollY', {
      value: 920,
      configurable: true,
    })
    const scrollToSpy = vi.fn()
    Object.defineProperty(window, 'scrollTo', {
      value: scrollToSpy,
      configurable: true,
    })

    runDirectionalPaneTransition({
      direction: 1,
      target: 'view',
      update: vi.fn(),
    })
    expect(scrollToSpy).not.toHaveBeenCalled()

    runDirectionalPaneTransition({
      direction: 1,
      target: 'view',
      resetScroll: true,
      update: vi.fn(),
    })
    expect(scrollToSpy).toHaveBeenCalledTimes(1)
    expect(scrollToSpy).toHaveBeenCalledWith({
      top: 0,
      behavior: 'instant',
    })

    Object.defineProperty(window, 'scrollY', {
      value: 0,
      configurable: true,
    })
  })

  it('computes mini-bar expansion timings (480ms mobile, 320ms desktop, 150ms reduced)', () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 1280,
      configurable: true,
    })
    expect(getMiniBarExpansionTiming()).toEqual({
      durationMs: 320,
      easing: MIRO_SPRING_CURVE,
      reduced: false,
    })

    Object.defineProperty(window, 'innerWidth', {
      value: 390,
      configurable: true,
    })
    expect(getMiniBarExpansionTiming()).toEqual({
      durationMs: 480,
      easing: MIRO_SPRING_CURVE,
      reduced: false,
    })

    stubMatchMedia(true)
    expect(getMiniBarExpansionTiming()).toEqual({
      durationMs: REDUCED_MOTION_FADE_MS,
      easing: 'ease-out',
      reduced: true,
    })
  })

  it('runs mini-bar View Transition with bar, badge, title & meta markers and cleans up cleanly', async () => {
    stubMatchMedia(false)
    Object.defineProperty(window, 'innerWidth', {
      value: 390,
      configurable: true,
    })

    const bar = document.createElement('div')
    const badge = document.createElement('div')
    const title = document.createElement('div')
    const meta = document.createElement('div')
    bar.append(badge, title, meta)
    document.body.appendChild(bar)

    let resolveVt!: () => void
    const finished = new Promise<void>((res) => {
      resolveVt = res
    })
    let seenScopeDuringUpdate: string | undefined
    let seenBarMarker = false
    let seenBadgeMarker = false
    let seenTitleMarker = false
    let seenMetaMarker = false

    const startViewTransition = vi.fn((cb: () => void) => {
      seenScopeDuringUpdate = document.documentElement.dataset.vtScope
      seenBarMarker = bar.dataset.vtCard === 'true'
      seenBadgeMarker = badge.dataset.vtBadge === 'true'
      seenTitleMarker = title.dataset.vtTitle === 'true'
      seenMetaMarker = meta.dataset.vtMeta === 'true'
      cb()
      return { finished, skipTransition: vi.fn() }
    })

    Object.defineProperty(document, 'startViewTransition', {
      value: startViewTransition,
      configurable: true,
    })

    const update = vi.fn()
    runMiniBarExpansionTransition({
      origin: {
        barElement: bar,
        badgeElement: badge,
        titleElement: title,
        metaElement: meta,
      },
      update,
    })

    expect(startViewTransition).toHaveBeenCalledTimes(1)
    expect(seenScopeDuringUpdate).toBe('bar')
    expect(seenBarMarker).toBe(true)
    expect(seenBadgeMarker).toBe(true)
    expect(seenTitleMarker).toBe(true)
    expect(seenMetaMarker).toBe(true)
    expect(
      document.documentElement.style.getPropertyValue(
        '--miro-card-vt-duration',
      ),
    ).toBe('480ms')
    expect(
      document.documentElement.style.getPropertyValue('--miro-vt-easing'),
    ).toBe(MIRO_SPRING_CURVE)
    expect(bar.dataset.vtCard).toBeUndefined()
    expect(badge.dataset.vtBadge).toBeUndefined()
    expect(title.dataset.vtTitle).toBeUndefined()
    expect(meta.dataset.vtMeta).toBeUndefined()
    expect(update).toHaveBeenCalledTimes(1)

    resolveVt()
    await finished
    await Promise.resolve()
    await Promise.resolve()
    expect(document.documentElement.dataset.vtScope).toBeUndefined()
    bar.remove()
  })

  it('falls back to direct/fade transition when View Transitions are unavailable or reduced', () => {
    stubMatchMedia(true)
    const startViewTransition = vi.fn()
    Object.defineProperty(document, 'startViewTransition', {
      value: startViewTransition,
      configurable: true,
    })

    const bar = document.createElement('div')
    document.body.appendChild(bar)
    const pane = document.createElement('div')
    const animate = vi.fn().mockReturnValue({
      cancel: vi.fn(),
      onfinish: null,
      oncancel: null,
    })
    pane.animate = animate
    const update = vi.fn()

    runMiniBarExpansionTransition({
      origin: { barElement: bar },
      paneElement: pane,
      update,
    })

    expect(startViewTransition).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledTimes(1)
    expect(animate).toHaveBeenCalledWith([{ opacity: 0.72 }, { opacity: 1 }], {
      duration: REDUCED_MOTION_FADE_MS,
      easing: 'ease-out',
    })
    bar.remove()
  })
})
