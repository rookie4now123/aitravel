import * as React from 'react'
import { cn } from '@/lib/utils'
import {
  REDUCED_MOTION_FADE_MS,
  getTabTransitionTiming,
} from '../../utils/motion'
import type { MotionTrigger } from '../../utils/motion'

export type SegmentedPillContextValue = {
  activeValue: string
  hasMeasured: boolean
  pillClassName: string
  registerItem: (value: string, el: HTMLElement | null) => void
  notifyTrigger: (trigger: MotionTrigger) => void
}

const SegmentedPillContext =
  React.createContext<SegmentedPillContextValue | null>(null)

export function useSegmentedPillItem(value: string) {
  const ctx = React.useContext(SegmentedPillContext)
  const ref = React.useCallback(
    (node: HTMLElement | null) => {
      ctx?.registerItem(value, node)
    },
    [ctx, value],
  )

  const isActive = ctx?.activeValue === value
  const fallbackClassName =
    isActive && !ctx.hasMeasured ? ctx.pillClassName : ''

  return {
    ref,
    isActive,
    fallbackClassName,
    onPointerDown: () => ctx?.notifyTrigger('pointer'),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (
        e.key === 'Enter' ||
        e.key === ' ' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        ctx?.notifyTrigger('keyboard')
      }
    },
  }
}

interface PillRect {
  x: number
  y: number
  width: number
  height: number
}

function buildStretchKeyframes(from: PillRect, to: PillRect): Keyframe[] {
  const sx0 = to.width > 0 ? from.width / to.width : 1
  const sy0 = to.height > 0 ? from.height / to.height : 1

  const sameRow =
    Math.abs(to.y - from.y) <= Math.max(from.height, to.height) * 0.5
  const movingRight = to.x > from.x
  const movingLeft = to.x < from.x

  let midX: number
  let midY: number
  let midW: number

  // Peak stretch: leading edge moves first, trailing edge follows, height dips ~15%
  const avgH = (from.height + to.height) / 2
  const midH = avgH * 0.85

  if (sameRow && (movingRight || movingLeft)) {
    if (movingRight) {
      const leadEdge =
        from.x + from.width + (to.x + to.width - (from.x + from.width)) * 0.84
      const trailEdge = from.x + (to.x - from.x) * 0.28
      midX = trailEdge
      midW = Math.max(
        Math.min(from.width, to.width) * 0.9,
        leadEdge - trailEdge,
      )
    } else {
      const leadEdge = from.x + (to.x - from.x) * 0.84
      const trailEdge =
        from.x + from.width + (to.x + to.width - (from.x + from.width)) * 0.28
      midX = leadEdge
      midW = Math.max(
        Math.min(from.width, to.width) * 0.9,
        trailEdge - leadEdge,
      )
    }
    const baseMidY = from.y + (to.y - from.y) * 0.5
    midY = baseMidY + (avgH - midH) / 2
  } else {
    midX = (from.x + to.x) / 2
    midY = (from.y + to.y) / 2 + (avgH - midH) / 2
    midW = (from.width + to.width) / 2
  }

  const sxMid = to.width > 0 ? midW / to.width : 1
  const syMid = to.height > 0 ? midH / to.height : 1

  return [
    {
      transform: `translate3d(${from.x}px, ${from.y}px, 0) scale(${sx0}, ${sy0})`,
    },
    {
      offset: 0.38,
      transform: `translate3d(${midX}px, ${midY}px, 0) scale(${sxMid}, ${syMid})`,
    },
    {
      transform: `translate3d(${to.x}px, ${to.y}px, 0) scale(1, 1)`,
    },
  ]
}

export interface SegmentedPillGroupProps {
  value: string
  children: React.ReactNode
  className?: string
  pillClassName?: string
  role?: React.AriaRole
  'aria-label'?: string
}

export function SegmentedPillGroup({
  value,
  children,
  className,
  pillClassName,
  role,
  'aria-label': ariaLabel,
}: SegmentedPillGroupProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const pillRef = React.useRef<HTMLSpanElement | null>(null)
  const itemsRef = React.useRef<Map<string, HTMLElement>>(new Map())
  const prevValueRef = React.useRef<string>(value)
  const lastRectRef = React.useRef<PillRect | null>(null)
  const animationRef = React.useRef<Animation | null>(null)
  const triggerRef = React.useRef<MotionTrigger>('pointer')
  const hasMeasuredRef = React.useRef(false)
  const [hasMeasured, setHasMeasured] = React.useState(false)

  const registerItem = React.useCallback(
    (itemValue: string, el: HTMLElement | null) => {
      if (el) {
        itemsRef.current.set(itemValue, el)
      } else {
        itemsRef.current.delete(itemValue)
      }
    },
    [],
  )

  const notifyTrigger = React.useCallback((trigger: MotionTrigger) => {
    triggerRef.current = trigger
  }, [])

  const measureRelativeRect = React.useCallback(
    (targetEl: HTMLElement): PillRect | null => {
      const container = containerRef.current
      if (!container) {
        return null
      }
      const cRect = container.getBoundingClientRect()
      const tRect = targetEl.getBoundingClientRect()
      return {
        x: tRect.left - cRect.left - container.clientLeft,
        y: tRect.top - cRect.top - container.clientTop,
        width: tRect.width,
        height: tRect.height,
      }
    },
    [],
  )

  const snapPillToRect = React.useCallback((rect: PillRect) => {
    const pill = pillRef.current
    if (!pill) {
      return
    }
    pill.style.width = `${rect.width}px`
    pill.style.height = `${rect.height}px`
    pill.style.transform = `translate3d(${rect.x}px, ${rect.y}px, 0)`
    lastRectRef.current = rect
  }, [])

  // Measure and animate when active value changes
  React.useLayoutEffect(() => {
    const pill = pillRef.current
    const container = containerRef.current
    const targetEl = itemsRef.current.get(value)

    if (!pill || !container || !targetEl) {
      prevValueRef.current = value
      return
    }

    const toRect = measureRelativeRect(targetEl)
    if (!toRect || toRect.width === 0 || toRect.height === 0) {
      return
    }

    // Read current in-flight visual rect BEFORE cancelling animation for seamless interruption
    let fromRect: PillRect | null = null
    if (hasMeasuredRef.current && prevValueRef.current !== value) {
      if (animationRef.current) {
        const cRect = container.getBoundingClientRect()
        const pRect = pill.getBoundingClientRect()
        if (pRect.width > 0 && pRect.height > 0) {
          fromRect = {
            x: pRect.left - cRect.left - container.clientLeft,
            y: pRect.top - cRect.top - container.clientTop,
            width: pRect.width,
            height: pRect.height,
          }
        }
      }
      if (!fromRect) {
        fromRect = lastRectRef.current
      }
    }

    if (animationRef.current) {
      animationRef.current.cancel()
      animationRef.current = null
    }

    snapPillToRect(toRect)
    if (!hasMeasuredRef.current) {
      hasMeasuredRef.current = true
      setHasMeasured(true)
    }

    const didChange = prevValueRef.current !== value
    prevValueRef.current = value

    if (!didChange || !fromRect || typeof pill.animate !== 'function') {
      return
    }

    const { pillDurationMs, easing, reduced } = getTabTransitionTiming(
      triggerRef.current,
    )
    triggerRef.current = 'pointer'

    if (reduced) {
      const anim = pill.animate([{ opacity: 0.72 }, { opacity: 1 }], {
        duration: REDUCED_MOTION_FADE_MS,
        easing: 'ease-out',
      })
      animationRef.current = anim
      anim.onfinish = () => {
        if (animationRef.current === anim) {
          animationRef.current = null
        }
      }
      return
    }

    const keyframes = buildStretchKeyframes(fromRect, toRect)
    const anim = pill.animate(keyframes, {
      duration: pillDurationMs,
      easing,
    })
    animationRef.current = anim
    anim.onfinish = () => {
      if (animationRef.current === anim) {
        animationRef.current = null
      }
    }
  }, [value, measureRelativeRect, snapPillToRect])

  // Reposition immediately without animating on viewport/container resize (Section 4 static exemption)
  React.useEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === 'undefined') {
      return
    }

    const observer = new ResizeObserver(() => {
      const targetEl = itemsRef.current.get(prevValueRef.current)
      if (!targetEl) {
        return
      }
      const nextRect = measureRelativeRect(targetEl)
      if (!nextRect || nextRect.width === 0 || nextRect.height === 0) {
        return
      }
      const prev = lastRectRef.current
      if (
        prev &&
        Math.abs(nextRect.x - prev.x) < 0.5 &&
        Math.abs(nextRect.y - prev.y) < 0.5 &&
        Math.abs(nextRect.width - prev.width) < 0.5 &&
        Math.abs(nextRect.height - prev.height) < 0.5
      ) {
        return
      }
      if (animationRef.current) {
        animationRef.current.cancel()
        animationRef.current = null
      }
      snapPillToRect(nextRect)
    })

    observer.observe(container)
    const activeTarget = itemsRef.current.get(value)
    if (activeTarget) {
      observer.observe(activeTarget)
    }

    return () => observer.disconnect()
  }, [value, measureRelativeRect, snapPillToRect])

  const resolvedPillClassName = pillClassName || 'bg-[var(--miro-primary)]'

  const contextValue = React.useMemo<SegmentedPillContextValue>(
    () => ({
      activeValue: value,
      hasMeasured,
      pillClassName: resolvedPillClassName,
      registerItem,
      notifyTrigger,
    }),
    [value, hasMeasured, resolvedPillClassName, registerItem, notifyTrigger],
  )

  return (
    <SegmentedPillContext.Provider value={contextValue}>
      <div
        ref={containerRef}
        data-segmented-pill-group="true"
        data-pill-measured={hasMeasured ? 'true' : 'false'}
        role={role}
        aria-label={ariaLabel}
        className={cn('relative inline-flex items-center', className)}
      >
        <span
          ref={pillRef}
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute top-0 left-0 z-0 rounded-full origin-top-left',
            hasMeasured ? 'opacity-100' : 'opacity-0',
            resolvedPillClassName,
          )}
        />
        {children}
      </div>
    </SegmentedPillContext.Provider>
  )
}
