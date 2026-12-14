import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play, SkipForward, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { samplePathAt } from '../../utils/mapGeometry'
import type { LatLngTuple, TripPlaybackStep } from '../../utils/mapGeometry'
import { prefersReducedMotion } from '../../utils/motion'

type Props = {
  map: any
  steps: TripPlaybackStep[]
  scopeDay?: number | 'all'
  isDark: boolean
  externalStopSignal?: number
  onActiveDayChange?: (dayIndex: number | 'all') => void
  onPlayingChange?: (playing: boolean) => void
}

function createVehicleMarkerHtml(
  mode: string,
  headingDeg: number,
  color: string,
  isDark: boolean,
): string {
  const bg = isDark ? '#1c1c21' : '#ffffff'

  if (mode === 'flight') {
    return `
      <div style="width:34px;height:34px;border-radius:999px;background:${bg};border:2px solid ${color};display:flex;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(5,0,56,0.28);">
        <svg data-vehicle-arrow="true" width="18" height="18" viewBox="0 0 24 24" fill="${color}" style="transform:rotate(${headingDeg.toFixed(1)}deg);display:block;">
          <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"/>
        </svg>
      </div>
    `
  }

  const emoji =
    mode === 'train'
      ? '🚆'
      : mode === 'car'
        ? '🚗'
        : mode === 'vessel'
          ? '⛴️'
          : '🚶'

  return `
    <div style="width:32px;height:32px;border-radius:999px;background:${bg};border:2px solid ${color};display:flex;align-items:center;justify-content:center;font-size:15px;box-shadow:0 4px 12px rgba(5,0,56,0.25);">
      ${emoji}
    </div>
  `
}

function createArrivalRadarHtml(color: string): string {
  return `
    <div style="position:relative;width:28px;height:28px;display:flex;align-items:center;justify-content:center;">
      <span class="miro-pin-radar" style="border-color:${color};"></span>
      <span style="width:10px;height:10px;border-radius:999px;background:${color};border:2px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.25);"></span>
    </div>
  `
}

export default function TripPlaybackController({
  map,
  steps,
  scopeDay = 'all',
  isDark,
  externalStopSignal = 0,
  onActiveDayChange,
  onPlayingChange,
}: Props) {
  const [status, setStatus] = useState<'idle' | 'playing' | 'paused'>('idle')
  const [stepIndex, setStepIndex] = useState(0)
  const [speed, setSpeed] = useState<1 | 2>(1)

  const playbackLayerRef = useRef<any>(null)
  const rafRef = useRef<number | null>(null)
  const timerRef = useRef<number | null>(null)
  const progressRef = useRef(0)
  const statusRef = useRef<'idle' | 'playing' | 'paused'>('idle')
  const speedRef = useRef<1 | 2>(1)
  const stepIndexRef = useRef(0)
  const onActiveDayChangeRef = useRef(onActiveDayChange)
  const onPlayingChangeRef = useRef(onPlayingChange)
  const scopeDayRef = useRef<number | 'all'>(scopeDay)
  const lockedScopeDayRef = useRef<number | 'all'>(scopeDay)

  statusRef.current = status
  speedRef.current = speed
  stepIndexRef.current = stepIndex
  onActiveDayChangeRef.current = onActiveDayChange
  onPlayingChangeRef.current = onPlayingChange
  scopeDayRef.current = scopeDay

  const stepsSignature = useMemo(
    () => steps.map((s) => s.id).join('|'),
    [steps],
  )
  const prevStepsSigRef = useRef(stepsSignature)

  const clearTimers = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const clearPlaybackLayer = useCallback(() => {
    clearTimers()
    if (playbackLayerRef.current) {
      playbackLayerRef.current.clearLayers()
    }
  }, [clearTimers])

  const stopPlayback = useCallback(
    (resetMapToAll = false) => {
      clearPlaybackLayer()
      progressRef.current = 0
      statusRef.current = 'idle'
      stepIndexRef.current = 0
      setStatus('idle')
      setStepIndex(0)
      onPlayingChangeRef.current?.(false)
      if (resetMapToAll && lockedScopeDayRef.current === 'all') {
        onActiveDayChangeRef.current?.('all')
      }
    },
    [clearPlaybackLayer],
  )

  useEffect(() => {
    if (!map || !window.L) {
      return
    }
    const layer = window.L.layerGroup().addTo(map)
    playbackLayerRef.current = layer
    return () => {
      clearTimers()
      try {
        map.removeLayer(layer)
      } catch {
        // map already unmounted
      }
      playbackLayerRef.current = null
    }
  }, [map, clearTimers])

  useEffect(() => {
    if (externalStopSignal > 0 && statusRef.current !== 'idle') {
      stopPlayback(false)
    }
  }, [externalStopSignal, stopPlayback])

  useEffect(() => {
    if (prevStepsSigRef.current === stepsSignature) {
      return
    }
    prevStepsSigRef.current = stepsSignature
    if (statusRef.current !== 'idle') {
      stopPlayback(false)
    } else if (stepIndexRef.current >= steps.length) {
      stepIndexRef.current = 0
      setStepIndex(0)
    }
  }, [steps.length, stepsSignature, stopPlayback])

  const runStep = useCallback(
    (idx: number, resumeFromT = 0) => {
      if (!map || !window.L || !playbackLayerRef.current) {
        return
      }
      if (idx >= steps.length) {
        stopPlayback(true)
        return
      }

      clearPlaybackLayer()
      setStepIndex(idx)
      stepIndexRef.current = idx

      const L = window.L
      const layer = playbackLayerRef.current
      const step = steps[idx]
      const reduced = prefersReducedMotion()

      if (step.kind === 'intercity') {
        if (lockedScopeDayRef.current === 'all') {
          onActiveDayChangeRef.current?.('all')
        }
        const bounds = L.latLngBounds(step.path)
        if (reduced) {
          map.fitBounds(bounds, { padding: [56, 56], animate: false })
        } else {
          map.flyToBounds(bounds, { padding: [56, 56], duration: 0.7 })
        }
      } else if (step.kind === 'local') {
        if (lockedScopeDayRef.current === 'all') {
          onActiveDayChangeRef.current?.(step.dayIndex)
        }
        const bounds = L.latLngBounds(step.path)
        if (reduced) {
          map.fitBounds(bounds, {
            padding: [70, 70],
            maxZoom: 15,
            animate: false,
          })
        } else {
          map.flyToBounds(bounds, {
            padding: [70, 70],
            maxZoom: 15,
            duration: 0.7,
          })
        }
      } else {
        if (lockedScopeDayRef.current === 'all') {
          onActiveDayChangeRef.current?.(step.dayIndex)
        }
        if (reduced) {
          map.setView(step.coord, 14, { animate: false })
        } else {
          map.flyTo(step.coord, 14, { duration: 0.65 })
        }
      }

      if (step.kind === 'spot_only') {
        const color = isDark ? '#7c92ff' : '#4262ff'
        L.marker(step.coord, {
          interactive: false,
          icon: L.divIcon({
            className: 'custom-playback-radar',
            html: createArrivalRadarHtml(color),
            iconSize: [28, 28],
            iconAnchor: [14, 14],
          }),
        }).addTo(layer)

        progressRef.current = 1
        timerRef.current = window.setTimeout(
          () => {
            if (statusRef.current === 'playing') {
              runStep(idx + 1, 0)
            }
          },
          (reduced ? 1200 : 1600) / speedRef.current,
        )
        return
      }

      const mode =
        step.kind === 'intercity'
          ? step.mode
          : step.travelMode === 'car'
            ? 'car'
            : 'walk'
      const color =
        mode === 'flight'
          ? isDark
            ? '#7c92ff'
            : '#4262ff'
          : mode === 'vessel' || mode === 'walk'
            ? '#0fbcb0'
            : mode === 'train'
              ? isDark
                ? '#f2f3f7'
                : '#1c1c1e'
              : '#fcb900'

      const targetCoord: LatLngTuple = step.path[step.path.length - 1]

      if (reduced) {
        L.polyline(step.path, {
          color,
          weight: 4,
          opacity: 0.95,
          dashArray: mode === 'flight' ? '7, 6' : undefined,
        }).addTo(layer)

        L.marker(targetCoord, {
          interactive: false,
          icon: L.divIcon({
            className: 'custom-playback-radar',
            html: createArrivalRadarHtml('#00b473'),
            iconSize: [28, 28],
            iconAnchor: [14, 14],
          }),
        }).addTo(layer)

        progressRef.current = 1
        timerRef.current = window.setTimeout(() => {
          if (statusRef.current === 'playing') {
            runStep(idx + 1, 0)
          }
        }, 1400 / speedRef.current)
        return
      }

      const initial = samplePathAt(step.path, resumeFromT)
      const trailLine = L.polyline(initial.trail, {
        color,
        weight: step.kind === 'intercity' ? 4 : 3.5,
        opacity: 0.95,
      }).addTo(layer)

      const vehicleMarker = L.marker(initial.position, {
        interactive: false,
        zIndexOffset: 1000,
        icon: L.divIcon({
          className: 'custom-playback-vehicle',
          html: createVehicleMarkerHtml(
            mode,
            initial.headingDeg,
            color,
            isDark,
          ),
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        }),
      }).addTo(layer)

      const baseDurationMs = step.kind === 'intercity' ? 2400 : 1850
      const startDelayMs = resumeFromT > 0 ? 0 : 480

      const beginAnimation = () => {
        if (statusRef.current !== 'playing') {
          return
        }
        let lastFrameTime = performance.now()
        let currentT = resumeFromT

        const tick = (now: number) => {
          if (statusRef.current !== 'playing') {
            return
          }
          const dt = now - lastFrameTime
          lastFrameTime = now

          const stepDuration = baseDurationMs / speedRef.current
          currentT = Math.min(1, currentT + dt / stepDuration)
          progressRef.current = currentT

          const easedT =
            currentT < 0.5
              ? 2 * currentT * currentT
              : 1 - Math.pow(-2 * currentT + 2, 2) / 2

          const sampled = samplePathAt(step.path, easedT)
          trailLine.setLatLngs(sampled.trail)
          vehicleMarker.setLatLng(sampled.position)

          // Rotate the existing SVG arrow in place rather than recreating the Leaflet icon DOM on every frame
          if (
            mode === 'flight' &&
            typeof vehicleMarker.getElement === 'function'
          ) {
            const arrow = vehicleMarker
              .getElement()
              ?.querySelector('[data-vehicle-arrow]') as HTMLElement | null
            if (arrow) {
              arrow.style.transform = `rotate(${sampled.headingDeg.toFixed(1)}deg)`
            }
          }

          if (currentT < 1) {
            rafRef.current = window.requestAnimationFrame(tick)
          } else {
            L.marker(targetCoord, {
              interactive: false,
              icon: L.divIcon({
                className: 'custom-playback-radar',
                html: createArrivalRadarHtml('#00b473'),
                iconSize: [28, 28],
                iconAnchor: [14, 14],
              }),
            }).addTo(layer)

            timerRef.current = window.setTimeout(() => {
              if (statusRef.current === 'playing') {
                progressRef.current = 0
                runStep(idx + 1, 0)
              }
            }, 950 / speedRef.current)
          }
        }

        rafRef.current = window.requestAnimationFrame(tick)
      }

      if (startDelayMs > 0) {
        timerRef.current = window.setTimeout(beginAnimation, startDelayMs)
      } else {
        beginAnimation()
      }
    },
    [clearPlaybackLayer, isDark, map, steps, stopPlayback],
  )

  function handlePlayOrPause() {
    if (steps.length === 0) {
      return
    }
    if (status === 'playing') {
      clearTimers()
      statusRef.current = 'paused'
      setStatus('paused')
      return
    }
    if (status === 'paused') {
      statusRef.current = 'playing'
      setStatus('playing')
      runStep(stepIndexRef.current, progressRef.current)
      return
    }
    lockedScopeDayRef.current = scopeDayRef.current
    statusRef.current = 'playing'
    setStatus('playing')
    onPlayingChangeRef.current?.(true)
    progressRef.current = 0
    runStep(0, 0)
  }

  function handleNextStep() {
    if (steps.length === 0) {
      return
    }
    const nextIdx = stepIndexRef.current + 1
    if (nextIdx >= steps.length) {
      stopPlayback(true)
      return
    }
    statusRef.current = 'playing'
    setStatus('playing')
    onPlayingChangeRef.current?.(true)
    progressRef.current = 0
    runStep(nextIdx, 0)
  }

  if (steps.length === 0) {
    return null
  }

  const safeStepIndex = Math.min(stepIndex, steps.length - 1)
  const activeStep = steps[safeStepIndex]
  const modeIcon =
    activeStep.kind === 'intercity'
      ? activeStep.mode === 'flight'
        ? '✈️'
        : activeStep.mode === 'train'
          ? '🚆'
          : activeStep.mode === 'car'
            ? '🚗'
            : '⛴️'
      : activeStep.kind === 'local'
        ? activeStep.travelMode === 'car'
          ? '🚗'
          : '🚶'
        : '📍'

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant={status === 'playing' ? 'blue' : 'yellow'}
            onClick={handlePlayOrPause}
            className="h-8 px-3.5 text-xs font-semibold"
          >
            {status === 'playing' ? (
              <>
                <Pause className="h-3.5 w-3.5" />
                Pause
              </>
            ) : status === 'paused' ? (
              <>
                <Play className="h-3.5 w-3.5" />
                Resume
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                {scopeDay === 'all' ? 'Play Trip' : `Play Day ${scopeDay}`}
              </>
            )}
          </Button>

          {status !== 'idle' && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleNextStep}
                className="h-8 px-2.5 text-xs"
                title="Next step"
                aria-label="Next step"
              >
                <SkipForward className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => stopPlayback(true)}
                className="h-8 px-2.5 text-xs"
                title="Stop replay"
                aria-label="Stop replay"
              >
                <Square className="h-3.5 w-3.5" />
              </Button>
            </>
          )}

          <button
            type="button"
            onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))}
            className="h-8 rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-2.5 text-[11px] font-mono font-semibold text-[var(--miro-ink)] hover:bg-[var(--miro-hairline-soft)] transition cursor-pointer"
            title="Toggle replay speed"
            aria-label={`Replay speed ${speed}x`}
          >
            {speed}x
          </button>
        </div>

        <span className="text-[11px] text-[var(--miro-slate)]">
          {status === 'idle'
            ? `${steps.length} animated journey steps`
            : `Step ${safeStepIndex + 1} / ${steps.length}`}
        </span>
      </div>

      {status !== 'idle' && (
        <div className="rounded-xl border border-[var(--miro-blue)]/30 bg-[var(--miro-surface-featured)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-base shrink-0">{modeIcon}</span>
            <div className="min-w-0">
              <div className="font-semibold text-[var(--miro-ink-deep)] truncate">
                {activeStep.label}
              </div>
              <div className="text-[11px] text-[var(--miro-slate)] truncate">
                {activeStep.sublabel}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {steps.map((s, i) => (
              <span
                key={s.id}
                className={`h-1.5 rounded-full transition-all ${
                  i === safeStepIndex
                    ? 'w-4 bg-[var(--miro-blue)]'
                    : i < safeStepIndex
                      ? 'w-1.5 bg-[var(--miro-success)]'
                      : 'w-1.5 bg-[var(--miro-hairline-strong)]'
                }`}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
