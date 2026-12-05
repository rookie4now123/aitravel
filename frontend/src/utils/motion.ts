import { flushSync } from 'react-dom'

export const MIRO_SPRING_CURVE = 'cubic-bezier(.32, .72, 0, 1)'
export const REDUCED_MOTION_FADE_MS = 150

export type MotionTrigger = 'pointer' | 'keyboard'

export function prefersReducedMotion(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function isMobileViewport(): boolean {
  if (typeof window === 'undefined') {
    return false
  }
  return window.innerWidth < 768
}

export function getTabTransitionTiming(trigger: MotionTrigger = 'pointer'): {
  pillDurationMs: number
  paneDurationMs: number
  easing: string
  reduced: boolean
} {
  if (prefersReducedMotion()) {
    return {
      pillDurationMs: REDUCED_MOTION_FADE_MS,
      paneDurationMs: REDUCED_MOTION_FADE_MS,
      easing: 'ease-out',
      reduced: true,
    }
  }

  const mobile = isMobileViewport()
  // Mobile: 420ms selection pill; Desktop: 2/3 duration (~280ms), shorter for keyboard
  const basePillMs = mobile ? 420 : trigger === 'keyboard' ? 210 : 280
  const basePaneMs = mobile ? 400 : trigger === 'keyboard' ? 200 : 265

  return {
    pillDurationMs: basePillMs,
    paneDurationMs: basePaneMs,
    easing: MIRO_SPRING_CURVE,
    reduced: false,
  }
}

let activePaneAnimation: Animation | null = null
let activeCardCleanup: (() => void) | null = null
let activeCardViewTransition: { skipTransition?: () => void } | null = null

export type ViewTransitionTarget = 'view' | 'subtab' | 'weather'

export interface DirectionalPaneTransitionOptions {
  direction: -1 | 0 | 1
  trigger?: MotionTrigger
  target?: ViewTransitionTarget
  paneElement?: HTMLElement | null
  resetScroll?: boolean
  update: () => void
}

export interface CardExpansionOrigin {
  cardElement: HTMLElement | null
  accentElement?: HTMLElement | null
  titleElement?: HTMLElement | null
}

export interface CardExpansionTransitionOptions {
  origin?: CardExpansionOrigin | null
  paneElement?: HTMLElement | null
  update: () => void
}

export interface MiniBarExpansionOrigin {
  barElement: HTMLElement | null
  badgeElement?: HTMLElement | null
  titleElement?: HTMLElement | null
  metaElement?: HTMLElement | null
}

export interface MiniBarExpansionTransitionOptions {
  origin?: MiniBarExpansionOrigin | null
  paneElement?: HTMLElement | null
  update: () => void
}

function getViewExpansionTiming(scope: 'card' | 'bar'): {
  durationMs: number
  easing: string
  reduced: boolean
} {
  if (prefersReducedMotion()) {
    return {
      durationMs: REDUCED_MOTION_FADE_MS,
      easing: 'ease-out',
      reduced: true,
    }
  }

  const mobile = isMobileViewport()
  return {
    durationMs: scope === 'bar' ? (mobile ? 480 : 320) : mobile ? 500 : 340,
    easing: MIRO_SPRING_CURVE,
    reduced: false,
  }
}

export function getCardExpansionTiming(): {
  durationMs: number
  easing: string
  reduced: boolean
} {
  return getViewExpansionTiming('card')
}

export function getMiniBarExpansionTiming(): {
  durationMs: number
  easing: string
  reduced: boolean
} {
  return getViewExpansionTiming('bar')
}

export const ACCORDION_STAGGER_MS = 25
export const GRID_REFLOW_STAGGER_MS = 25
export const PANEL_STAGGER_MS = 25

export function getPanelUnfoldTiming(kind: 'drawer' | 'select'): {
  durationMs: number
  staggerMs: number
  easing: string
  reduced: boolean
} {
  if (prefersReducedMotion()) {
    return {
      durationMs: REDUCED_MOTION_FADE_MS,
      staggerMs: 0,
      easing: 'ease-out',
      reduced: true,
    }
  }

  const durationMs = kind === 'drawer' ? 360 : isMobileViewport() ? 330 : 220

  return {
    durationMs,
    staggerMs: PANEL_STAGGER_MS,
    easing: MIRO_SPRING_CURVE,
    reduced: false,
  }
}

export function getListReflowTiming(): {
  durationMs: number
  easing: string
  reduced: boolean
} {
  if (prefersReducedMotion()) {
    return {
      durationMs: REDUCED_MOTION_FADE_MS,
      easing: 'ease-out',
      reduced: true,
    }
  }

  return {
    durationMs: isMobileViewport() ? 320 : 220,
    easing: 'ease-in-out',
    reduced: false,
  }
}

export function getCompactReflowTiming(): {
  durationMs: number
  easing: string
  reduced: boolean
} {
  if (prefersReducedMotion()) {
    return {
      durationMs: REDUCED_MOTION_FADE_MS,
      easing: 'ease-out',
      reduced: true,
    }
  }

  return {
    durationMs: isMobileViewport() ? 280 : 200,
    easing: 'ease-in-out',
    reduced: false,
  }
}

export function getGridReflowTiming(): {
  durationMs: number
  exitDurationMs: number
  staggerMs: number
  easing: string
  reduced: boolean
} {
  if (prefersReducedMotion()) {
    return {
      durationMs: REDUCED_MOTION_FADE_MS,
      exitDurationMs: REDUCED_MOTION_FADE_MS,
      staggerMs: 0,
      easing: 'ease-out',
      reduced: true,
    }
  }

  const durationMs = isMobileViewport() ? 350 : 240
  return {
    durationMs,
    // Non-matches fade out in first ~30% (within 25-35% spec)
    exitDurationMs: Math.round(durationMs * 0.3),
    staggerMs: GRID_REFLOW_STAGGER_MS,
    easing: 'ease-in-out',
    reduced: false,
  }
}

export interface GridRectSnapshot {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Builds FLIP keyframes for a grid card moving from `prev` to `next`.
 * Same-row and same-column moves glide directly; cross-row column wraps
 * exit horizontally past the old row edge and re-enter at the new row edge
 * to avoid diagonal grid cutting.
 */
export function buildGridReflowKeyframes(
  prev: GridRectSnapshot,
  next: GridRectSnapshot,
): Keyframe[] | null {
  const dx = prev.left - next.left
  const dy = prev.top - next.top

  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
    return null
  }

  const sameRow = Math.abs(dy) < 8
  const sameCol = Math.abs(dx) < 8

  if (sameRow || sameCol) {
    return [
      { transform: `translate3d(${dx}px, ${dy}px, 0)` },
      { transform: 'translate3d(0, 0, 0)' },
    ]
  }

  // Row wrap: moving earlier (dy > 0) exits left edge & enters right edge;
  // moving later (dy < 0) exits right edge & enters left edge.
  const exitDir = dy > 0 ? -1 : 1
  const shiftX =
    exitDir * Math.min((next.width || prev.width || 220) * 0.42, 96)

  return [
    { opacity: 1, transform: `translate3d(${dx}px, ${dy}px, 0)` },
    {
      opacity: 0,
      offset: 0.44,
      transform: `translate3d(${dx + shiftX}px, ${dy}px, 0)`,
    },
    {
      opacity: 0,
      offset: 0.56,
      transform: `translate3d(${-shiftX}px, 0, 0)`,
    },
    { opacity: 1, transform: 'translate3d(0, 0, 0)' },
  ]
}

export function getAccordionTransitionTiming(): {
  durationMs: number
  staggerMs: number
  easing: string
  reduced: boolean
} {
  if (prefersReducedMotion()) {
    return {
      durationMs: REDUCED_MOTION_FADE_MS,
      staggerMs: 0,
      easing: 'ease-out',
      reduced: true,
    }
  }

  return {
    durationMs: isMobileViewport() ? 380 : 250,
    staggerMs: ACCORDION_STAGGER_MS,
    easing: MIRO_SPRING_CURVE,
    reduced: false,
  }
}

export function cancelActiveCardTransition(): void {
  if (activeCardViewTransition?.skipTransition) {
    try {
      activeCardViewTransition.skipTransition()
    } catch {
      // Ignore already-finished View Transitions
    }
  }
  activeCardViewTransition = null
  if (activeCardCleanup) {
    activeCardCleanup()
    activeCardCleanup = null
  }
}

function scrollWindowToTopInstant(): void {
  if (typeof window !== 'undefined' && window.scrollY > 0) {
    try {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
    } catch {
      // Ignore scroll errors in non-browser environments
    }
  }
}

/**
 * Runs a synchronized directional tab-content transition inside the target pane
 * using GPU-composited transform and opacity (keeping sticky headers above
 * pane content and avoiding top-layer View Transition snapshot clipping/delay).
 */
export function runDirectionalPaneTransition({
  direction,
  trigger = 'pointer',
  paneElement,
  resetScroll = false,
  update,
}: DirectionalPaneTransitionOptions): void {
  if (typeof document === 'undefined') {
    update()
    return
  }

  cancelActiveCardTransition()

  const { paneDurationMs, easing, reduced } = getTabTransitionTiming(trigger)

  if (activePaneAnimation) {
    activePaneAnimation.cancel()
    activePaneAnimation = null
  }

  const root = document.documentElement
  root.style.setProperty('--miro-vt-dir', String(direction))
  root.style.setProperty('--miro-vt-duration', `${paneDurationMs}ms`)
  root.style.setProperty('--miro-vt-easing', easing)

  flushSync(() => {
    update()
  })

  if (resetScroll) {
    scrollWindowToTopInstant()
  }

  if (!paneElement || typeof paneElement.animate !== 'function') {
    return
  }

  const offsetPx = direction * 20
  const anim =
    reduced || direction === 0
      ? paneElement.animate([{ opacity: 0.72 }, { opacity: 1 }], {
          duration: REDUCED_MOTION_FADE_MS,
          easing: 'ease-out',
        })
      : paneElement.animate(
          [
            {
              opacity: 0,
              transform: `translate3d(${offsetPx}px, 0, 0)`,
            },
            {
              opacity: 1,
              transform: 'translate3d(0, 0, 0)',
            },
          ],
          {
            duration: paneDurationMs,
            easing,
          },
        )

  activePaneAnimation = anim
  const clearIfCurrent = () => {
    if (activePaneAnimation === anim) {
      activePaneAnimation = null
    }
  }
  anim.onfinish = clearIfCurrent
  anim.oncancel = clearIfCurrent
}

type ExpansionDatasetKey =
  | 'vtCard'
  | 'vtAccent'
  | 'vtBadge'
  | 'vtTitle'
  | 'vtMeta'

function runScopedViewExpansionTransition({
  scope,
  fallbackDirection,
  primaryElement,
  markers,
  paneElement,
  update,
}: {
  scope: 'card' | 'bar'
  fallbackDirection: -1 | 1
  primaryElement: HTMLElement | null | undefined
  markers: Array<[HTMLElement | null | undefined, ExpansionDatasetKey]>
  paneElement?: HTMLElement | null
  update: () => void
}): void {
  if (typeof document === 'undefined') {
    update()
    return
  }

  cancelActiveCardTransition()
  if (activePaneAnimation) {
    activePaneAnimation.cancel()
    activePaneAnimation = null
  }

  const { durationMs, easing, reduced } = getViewExpansionTiming(scope)
  const root = document.documentElement
  root.style.setProperty('--miro-card-vt-duration', `${durationMs}ms`)
  root.style.setProperty('--miro-vt-easing', easing)

  const startVT = (
    document as Document & {
      startViewTransition?: (cb: () => void) => {
        finished: Promise<void>
        skipTransition?: () => void
      }
    }
  ).startViewTransition

  if (
    typeof startVT === 'function' &&
    !reduced &&
    primaryElement &&
    primaryElement.isConnected
  ) {
    const clearSourceMarkers = () => {
      for (const [el, key] of markers) {
        if (el) {
          delete el.dataset[key]
        }
      }
    }

    const cleanup = () => {
      clearSourceMarkers()
      delete root.dataset.vtScope
    }

    for (const [el, key] of markers) {
      if (el?.isConnected) {
        el.dataset[key] = 'true'
      }
    }
    root.dataset.vtScope = scope
    activeCardCleanup = cleanup

    try {
      const vt = startVT.call(document, () => {
        clearSourceMarkers()
        flushSync(() => {
          update()
        })
        scrollWindowToTopInstant()
      })
      activeCardViewTransition = vt
      void vt.finished
        .catch(() => {
          // Skipped or aborted transitions are expected if user navigates away mid-flight
        })
        .finally(() => {
          if (activeCardViewTransition === vt) {
            activeCardViewTransition = null
            if (activeCardCleanup === cleanup) {
              activeCardCleanup = null
            }
            cleanup()
          }
        })
      return
    } catch {
      cleanup()
      activeCardCleanup = null
      activeCardViewTransition = null
    }
  }

  runDirectionalPaneTransition({
    direction: reduced ? 0 : fallbackDirection,
    target: 'view',
    paneElement,
    resetScroll: true,
    update,
  })
}

/**
 * Expands a clicked Saved Trip card (frame, 16px->28px corners, pastel accent bar,
 * and destination title) into ResultOverview using the View Transitions API, falling
 * back to directional/fade pane transitions when unavailable or under reduced motion.
 */
export function runCardExpansionTransition({
  origin,
  paneElement,
  update,
}: CardExpansionTransitionOptions): void {
  runScopedViewExpansionTransition({
    scope: 'card',
    fallbackDirection: -1,
    primaryElement: origin?.cardElement,
    markers: [
      [origin?.cardElement, 'vtCard'],
      [origin?.accentElement, 'vtAccent'],
      [origin?.titleElement, 'vtTitle'],
    ],
    paneElement,
    update,
  })
}

/**
 * Expands the ChatPlanner inline "Itinerary Ready" bar (frame, badge,
 * origin -> destination title, and summary metrics) into ResultOverview via
 * View Transitions, scaling & dimming mobile backgrounds while expanding
 * cleanly inside the desktop view container.
 */
export function runMiniBarExpansionTransition({
  origin,
  paneElement,
  update,
}: MiniBarExpansionTransitionOptions): void {
  runScopedViewExpansionTransition({
    scope: 'bar',
    fallbackDirection: 1,
    primaryElement: origin?.barElement,
    markers: [
      [origin?.barElement, 'vtCard'],
      [origin?.badgeElement, 'vtBadge'],
      [origin?.titleElement, 'vtTitle'],
      [origin?.metaElement, 'vtMeta'],
    ],
    paneElement,
    update,
  })
}
