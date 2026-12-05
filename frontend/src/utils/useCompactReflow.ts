import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { getCompactReflowTiming } from './motion'

export interface CompactReflowOptions {
  /** Ordered keys of currently rendered items. */
  keys: readonly string[]
  /** Optional content signature to re-measure when existing items resize in-place. */
  layoutSignature?: string
  /** Pause reflow and reset baseline (e.g. while initial data is loading). */
  disabled?: boolean
  /** Reset baseline without animating when switching datasets (e.g. account switch). */
  resetKey?: string
  /** "y" for vertical stacks; "xy" for flex-wrap chip bars. */
  axis?: 'y' | 'xy'
  /** Optional anchor/scroll container so outer or inner scroll offsets do not trigger false FLIPs. */
  containerRef?: RefObject<HTMLElement | null>
}

interface RectPoint {
  left: number
  top: number
}

/**
 * Coordinates interruptible GPU-composited drop-in + FLIP layout reflow
 * for compact dynamic lists (preferences, live SSE steps, extracted slots).
 */
export function useCompactReflow({
  keys,
  layoutSignature,
  disabled = false,
  resetKey,
  axis = 'y',
  containerRef,
}: CompactReflowOptions) {
  const itemRefs = useRef<Map<string, HTMLElement>>(new Map())
  const animationsRef = useRef<Map<string, Animation>>(new Map())
  const prevRectsRef = useRef<Map<string, RectPoint> | null>(null)
  const prevResetKeyRef = useRef<string | undefined>(resetKey)
  const latestKeysRef = useRef<readonly string[]>(keys)
  latestKeysRef.current = keys

  const cancelAnimations = useCallback(() => {
    for (const anim of animationsRef.current.values()) {
      anim.cancel()
    }
    animationsRef.current.clear()
  }, [])

  useEffect(() => cancelAnimations, [cancelAnimations])

  const setItemRef = useCallback((key: string, el: HTMLElement | null) => {
    if (el) {
      itemRefs.current.set(key, el)
    } else {
      itemRefs.current.delete(key)
    }
  }, [])

  const keysSignature = keys.join('\u0000')

  useLayoutEffect(() => {
    if (prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey
      cancelAnimations()
      prevRectsRef.current = null
    }

    if (disabled) {
      cancelAnimations()
      prevRectsRef.current = null
      return
    }

    // Cancel running animations before reading settled layout rects
    cancelAnimations()

    const currentKeys = latestKeysRef.current
    const container = containerRef?.current
    const containerRect =
      container && container.isConnected
        ? container.getBoundingClientRect()
        : null
    const scrollLeft = container?.scrollLeft ?? 0
    const scrollTop = container?.scrollTop ?? 0

    const nextRects = new Map<string, RectPoint>()
    for (const key of currentKeys) {
      const el = itemRefs.current.get(key)
      if (!el || !el.isConnected) {
        continue
      }
      const r = el.getBoundingClientRect()
      nextRects.set(key, {
        left: containerRect ? r.left - containerRect.left + scrollLeft : r.left,
        top: containerRect ? r.top - containerRect.top + scrollTop : r.top,
      })
    }

    const prevRects = prevRectsRef.current
    prevRectsRef.current = nextRects

    if (!prevRects) {
      return
    }

    const { durationMs, easing, reduced } = getCompactReflowTiming()

    const track = (key: string, anim: Animation) => {
      animationsRef.current.set(key, anim)
      const clear = () => {
        if (animationsRef.current.get(key) === anim) {
          animationsRef.current.delete(key)
        }
      }
      anim.onfinish = clear
      anim.oncancel = clear
    }

    for (const key of currentKeys) {
      const el = itemRefs.current.get(key)
      const nextRect = nextRects.get(key)
      if (!el || !nextRect || typeof el.animate !== 'function') {
        continue
      }

      const prevRect = prevRects.get(key)
      if (!prevRect) {
        if (reduced) {
          track(
            key,
            el.animate([{ opacity: 0.72 }, { opacity: 1 }], {
              duration: durationMs,
              easing,
            }),
          )
        } else {
          track(
            key,
            el.animate(
              [
                {
                  opacity: 0,
                  transform: 'translate3d(0, -10px, 0) scale(0.96)',
                },
                {
                  opacity: 1,
                  transform: 'translate3d(0, 0, 0) scale(1)',
                },
              ],
              { duration: durationMs, easing },
            ),
          )
        }
        continue
      }

      if (reduced) {
        continue
      }

      const dx = axis === 'xy' ? prevRect.left - nextRect.left : 0
      const dy = prevRect.top - nextRect.top
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
        continue
      }

      const x = dx === 0 ? '0' : `${dx}px`
      const y = dy === 0 ? '0' : `${dy}px`
      track(
        key,
        el.animate(
          [
            { transform: `translate3d(${x}, ${y}, 0)` },
            { transform: 'translate3d(0, 0, 0)' },
          ],
          { duration: durationMs, easing },
        ),
      )
    }
  }, [
    axis,
    cancelAnimations,
    containerRef,
    disabled,
    keysSignature,
    layoutSignature,
    resetKey,
  ])

  return { setItemRef }
}
