1. "▶ Play My Trip" — Cinematic Map Replay (Best Showstopper!)

Add a ▶ Play Trip button right in your Interactive Route Map header that plays your entire trip like an animated travel film:

    City-to-City Flight / Train / Car Hop:

        Map zooms out to frame Warsaw → Paris (or Warsaw → Miami → LA → Warsaw).

        A rotated ✈️ plane (or 🚆 train / 🚗 car / ⛴️ ferry) glides smoothly along the curved Bézier arc, drawing the glowing route line live behind it!

        A sleek floating map HUD pill announces: Leg 1 · ✈️ Warsaw → Miami · 11.5h.

    Smooth Camera Swoop Into the City:

        When the plane lands, Leaflet smoothly flyTo()s down to street level in that city.

    Hotel

            
    →
    →

          

    View Spots Daily Animation:

        A smooth traveler marker (🚶 / 🚇 / 🚕) moves from 🏨 Hotel

                
        →
        →

              

        📍 Day 1 Spot

                
        →
        →

              

        📍 Day 2 Spot along a soft animated path!

        When it arrives at each spot, the pin gently pulses/pops and displays a floating caption ("Day 1 · 10:30 · Louvre Museum · Wierzynek"), while keeping your day card synced.

    Controls: Play / Pause, 1x / 2x Speed, Next Step, and Stop (and automatically snaps cleanly if prefers-reduced-motion is on).

2. Always-On Directional "Flowing" Route Lines & Hotel

        
→
→

      

Spot Paths (Subtle Everyday Polish)

Even without clicking Play:

    Directional Flight Arcs: Animate the dashed flight line (stroke-dashoffset CSS animation) so the dashes gently flow in the direction of travel (Warsaw → Miami → LA → Warsaw). At a glance, users immediately see which way the trip goes!

    Hotel

            
    →
    →

          

    View Spots Street Path: Right now TripRouteMap.tsx skips hotels when drawing daily lines (point.kind !== 'hotel'). Connecting 🏨 Hotel → 📍 Spot with a soft teal animated dotted line (and optionally fetching real street-hugging walking/driving paths from the free OSRM routing API router.project-osrm.org at $0 cost!) makes each day's local journey crystal clear.

    Pulsing Radar Ring: When a user clicks Focus Map on Day 3, add a soft expanding blue radar ring around Day 3's pin so the eye lands on it instantly.

3. Boarding-Pass Hover/Click Preview + Plane Progress Bar in GeneratingView

    Click a Boarding Pass Card (IntercityLegsSection): Clicking "✈️ Warsaw → Miami" scrolls to the map, frames that exact arc, and flies the little plane across it once!

    Live SSE Plane Progress Bar (GeneratingView.tsx): Instead of a plain straight bar while waiting 6–10 seconds for the AI Agent, put a tiny ✈️ gliding right on the tip of the progress bar (Origin ───✈️···· Destination) synced to progress.percent (0% → 100%)!

4. "Trip Story" Slideshow Mode (Optional Fun Extra)

A fullscreen "Preview as Story" button (like Instagram Stories / Spotify Wrapped for your itinerary):

    Slide 1: Animated full-route map (Warsaw ✈️ Miami ✈️ LA)

    Slide 2: Multi-climate weather & packing preview

    Slide 3–N: Day-by-Day hero/spot photo + restaurant + cost

    Final Slide: Rolling total budget summary

Which One Should We Build First?

My top recommendation is combining Idea 1 (▶ Play My Trip cinematic map replay: plane flying curved arcs

        
→
→

      

zoom into city

        
→
→

      

Hotel to Spot animation) + Idea 2 (directional flowing dashes + Hotel

        
→
→

      

Spot lines + pulsing active pin) right inside TripRouteMap.tsx—plus the gliding ✈️ on GeneratingView's progress bar!

### Solution
Great call keeping TripRouteMap.tsx lean. Here is a clean, modular architecture split into 3 reusable modules with zero extra npm packages:

    frontend/src/utils/mapGeometry.ts — pure geometry & chronological playback timeline builder (Bézier flight arcs, Hotel → Spot local curves, true Mercator heading angles for plane rotation).

    frontend/src/components/map/TripPlaybackController.tsx — reusable ▶ Play Trip cinematic replay component (rotated SVG airplane flying curved arcs

            
    →
    →

          

    smooth flyTo zoom into city

            
    →
    →

          

    animated Hotel → Spot hops

            
    →
    →

          

    arrival radar pulse + floating HUD + 1x/2x speed / pause / next / stop controls).

    frontend/src/components/plan/PlaneRouteProgressBar.tsx — reusable gliding-plane progress bar for GeneratingView.tsx (or any loading view).

1. New Reusable Utility: frontend/src/utils/mapGeometry.ts
import type { TravelLeg } from '../types'

export type LatLngTuple = [number, number]

export type MinimalMapPoint = {
  key: string
  dayIndex: number
  city?: string | null
  date: string
  theme: string
  name: string
  latitude: number | null | undefined
  longitude: number | null | undefined
  kind?: 'spot' | 'hotel'
}

export type TripPlaybackStep =
  | {
      id: string
      kind: 'intercity'
      dayIndex: number
      mode: string
      fromCity: string
      toCity: string
      path: LatLngTuple[]
      label: string
      sublabel: string
    }
  | {
      id: string
      kind: 'local'
      dayIndex: number
      city: string
      fromName: string
      toName: string
      path: LatLngTuple[]
      label: string
      sublabel: string
    }
  | {
      id: string
      kind: 'spot_only'
      dayIndex: number
      city: string
      coord: LatLngTuple
      label: string
      sublabel: string
    }

/**
 * Generate a smooth quadratic Bézier arc between two lat/lng coordinates.
 * Arches northward/perpendicularly for natural great-circle flight visuals.
 */
export function buildCurvedArcPoints(
  from: LatLngTuple,
  to: LatLngTuple,
  archMultiplier = 1,
  segments = 28,
): LatLngTuple[] {
  const [lat1, lng1] = from
  const [lat2, lng2] = to
  const dLat = lat2 - lat1
  const dLng = lng2 - lng1
  const dist = Math.hypot(dLat, dLng)
  if (dist < 0.0005) {
    return [from, to]
  }

  const midLat = (lat1 + lat2) / 2
  const midLng = (lng1 + lng2) / 2

  let perpLat = -dLng / dist
  let perpLng = dLat / dist

  if (perpLat < 0) {
    perpLat = -perpLat
    perpLng = -perpLng
  }

  const archHeight = Math.min(dist * 0.2, 16) * archMultiplier
  const ctrlLat = Math.max(-82, Math.min(82, midLat + perpLat * archHeight))
  const ctrlLng = midLng + perpLng * archHeight

  const arc: LatLngTuple[] = []
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments
    const inv = 1 - t
    const lat = inv * inv * lat1 + 2 * inv * t * ctrlLat + t * t * lat2
    const lng = inv * inv * lng1 + 2 * inv * t * ctrlLng + t * t * lng2
    arc.push([lat, lng])
  }
  return arc
}

/**
 * Gentle curved path for short street-level Hotel -> Spot hops.
 */
export function buildLocalPathPoints(
  from: LatLngTuple,
  to: LatLngTuple,
  segments = 18,
): LatLngTuple[] {
  return buildCurvedArcPoints(from, to, 0.35, segments)
}

/**
 * Compute clockwise compass bearing (0° = North/Up, 90° = East/Right) on Web Mercator,
 * so a North-pointing SVG plane rotates accurately along the tangent of any arc.
 */
export function computeHeadingDegrees(
  from: LatLngTuple,
  to: LatLngTuple,
): number {
  const [lat1, lng1] = from
  const [lat2, lng2] = to
  const midLatRad = (((lat1 + lat2) / 2) * Math.PI) / 180
  const dx = (lng2 - lng1) * Math.cos(midLatRad)
  const dy = lat2 - lat1
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) {
    return 0
  }
  return (Math.atan2(dx, dy) * 180) / Math.PI
}

/**
 * Sample a point, tangent heading, and progressive trail slice along `path` at t ∈ [0, 1].
 */
export function samplePathAt(
  path: LatLngTuple[],
  t: number,
): {
  position: LatLngTuple
  headingDeg: number
  trail: LatLngTuple[]
} {
  if (path.length === 0) {
    return { position: [0, 0], headingDeg: 0, trail: [] }
  }
  if (path.length === 1) {
    return { position: path[0], headingDeg: 0, trail: [path[0]] }
  }

  const clamped = Math.max(0, Math.min(1, t))
  const totalSegs = path.length - 1
  const scaled = clamped * totalSegs
  const segIdx = Math.min(Math.floor(scaled), totalSegs - 1)
  const localT = scaled - segIdx

  const a = path[segIdx]
  const b = path[segIdx + 1]
  const pos: LatLngTuple = [
    a[0] + (b[0] - a[0]) * localT,
    a[1] + (b[1] - a[1]) * localT,
  ]

  const headingDeg = computeHeadingDegrees(a, b)
  const trail = [...path.slice(0, segIdx + 1), pos]
  return { position: pos, headingDeg, trail }
}

/**
 * Build a chronological door-to-door playback sequence interleaving inter-city flights/trains/cars
 * with daily Hotel -> View Spot local hops.
 */
export function buildTripPlaybackSteps(
  points: MinimalMapPoint[],
  intercityLegs: TravelLeg[],
): TripPlaybackStep[] {
  const validLegs = intercityLegs.filter(
    (leg) =>
      typeof leg.from_latitude === 'number' &&
      typeof leg.from_longitude === 'number' &&
      typeof leg.to_latitude === 'number' &&
      typeof leg.to_longitude === 'number',
  )

  const validPoints = points.filter(
    (p) =>
      typeof p.latitude === 'number' &&
      typeof p.longitude === 'number' &&
      !Number.isNaN(p.latitude) &&
      !Number.isNaN(p.longitude),
  )

  const daySet = new Set<number>()
  for (const p of validPoints) daySet.add(p.dayIndex)
  for (const l of validLegs) {
    if (l.departure_day != null) daySet.add(l.departure_day)
  }
  const sortedDays = Array.from(daySet).sort((a, b) => a - b)

  const seenPairs = new Map<string, number>()
  const steps: TripPlaybackStep[] = []
  const usedLegIndexes = new Set<number>()

  function pushLegStep(leg: TravelLeg, idx: number) {
    usedLegIndexes.add(idx)
    const from: LatLngTuple = [
      leg.from_latitude as number,
      leg.from_longitude as number,
    ]
    const to: LatLngTuple = [
      leg.to_latitude as number,
      leg.to_longitude as number,
    ]
    const mode = (leg.mode || 'flight').toLowerCase()
    const pairKey = [
      leg.from_city.trim().toLowerCase(),
      leg.to_city.trim().toLowerCase(),
    ]
      .sort()
      .join('|')
    const pairIdx = seenPairs.get(pairKey) ?? 0
    seenPairs.set(pairKey, pairIdx + 1)

    const path =
      mode === 'flight' || mode === 'vessel'
        ? buildCurvedArcPoints(from, to, pairIdx === 0 ? 1 : -0.75)
        : buildLocalPathPoints(from, to, 22)

    const durationPart = leg.estimated_duration_hours
      ? `~${leg.estimated_duration_hours.toFixed(1)}h`
      : ''
    const distPart = leg.estimated_distance_km
      ? `${Math.round(leg.estimated_distance_km).toLocaleString()} km`
      : ''
    const sublabel = [mode.toUpperCase(), durationPart, distPart]
      .filter(Boolean)
      .join(' · ')

    steps.push({
      id: `leg-${idx}-${leg.from_city}-${leg.to_city}`,
      kind: 'intercity',
      dayIndex: leg.departure_day ?? 1,
      mode,
      fromCity: leg.from_city,
      toCity: leg.to_city,
      path,
      label: `${leg.from_city} → ${leg.to_city}`,
      sublabel: `Day ${leg.departure_day ?? 1} · ${sublabel}`,
    })
  }

  for (const dayIdx of sortedDays) {
    const isLastDay = dayIdx === sortedDays[sortedDays.length - 1]
    const dayLegs = validLegs
      .map((leg, idx) => ({ leg, idx }))
      .filter(({ leg }) => leg.departure_day === dayIdx)

    // Outbound / transfer legs run BEFORE that day's local spots; return-home leg on the final day runs AFTER
    const preLegs = isLastDay && sortedDays.length > 1 ? [] : dayLegs
    const postLegs = isLastDay && sortedDays.length > 1 ? dayLegs : []

    preLegs.forEach(({ leg, idx }) => pushLegStep(leg, idx))

    const dayPoints = validPoints.filter((p) => p.dayIndex === dayIdx)
    const hotel = dayPoints.find((p) => p.kind === 'hotel')
    const spots = dayPoints.filter((p) => p.kind !== 'hotel')

    if (spots.length > 0) {
      let prevCoord: LatLngTuple | null = hotel
        ? [hotel.latitude as number, hotel.longitude as number]
        : null
      let prevName = hotel ? hotel.name : ''

      spots.forEach((spot, sIdx) => {
        const spotCoord: LatLngTuple = [
          spot.latitude as number,
          spot.longitude as number,
        ]
        const cityLabel = spot.city || ''
        if (prevCoord) {
          steps.push({
            id: `day-${dayIdx}-hop-${sIdx}`,
            kind: 'local',
            dayIndex: dayIdx,
            city: cityLabel,
            fromName: prevName,
            toName: spot.name,
            path: buildLocalPathPoints(prevCoord, spotCoord),
            label: `${prevName} → ${spot.name}`,
            sublabel: `Day ${dayIdx}${cityLabel ? ` · ${cityLabel}` : ''} · ${spot.theme}`,
          })
        } else {
          steps.push({
            id: `day-${dayIdx}-spot-${sIdx}`,
            kind: 'spot_only',
            dayIndex: dayIdx,
            city: cityLabel,
            coord: spotCoord,
            label: spot.name,
            sublabel: `Day ${dayIdx}${cityLabel ? ` · ${cityLabel}` : ''} · ${spot.theme}`,
          })
        }
        prevCoord = spotCoord
        prevName = spot.name
      })
    }

    postLegs.forEach(({ leg, idx }) => pushLegStep(leg, idx))
  }

  // Append any legs that lacked a departure_day
  validLegs.forEach((leg, idx) => {
    if (!usedLegIndexes.has(idx)) {
      pushLegStep(leg, idx)
    }
  })

  return steps
}

2. New Reusable Component: frontend/src/components/map/TripPlaybackController.tsx

Drop this reusable component into any Leaflet map to get full Play / Pause / 1x–2x Speed / Next / Stop playback with a rotated SVG plane, animated route drawing, Hotel

Spot traveler hops, arrival radar pulses, and a floating HUD!
import { useCallback, useEffect, useRef, useState } from 'react'
import { Pause, Play, SkipForward, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  samplePathAt,
  type LatLngTuple,
  type TripPlaybackStep,
} from '../../utils/mapGeometry'
import { prefersReducedMotion } from '../../utils/motion'

type Props = {
  map: any
  steps: TripPlaybackStep[]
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
    // North-pointing crisp SVG plane rotated accurately along curve tangent
    return `
      <div style="width:34px;height:34px;border-radius:999px;background:${bg};border:2px solid ${color};display:flex;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(5,0,56,0.28);">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="${color}" style="transform:rotate(${headingDeg.toFixed(1)}deg);display:block;">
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

  statusRef.current = status
  speedRef.current = speed
  stepIndexRef.current = stepIndex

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
      setStatus('idle')
      setStepIndex(0)
      onPlayingChange?.(false)
      if (resetMapToAll) {
        onActiveDayChange?.('all')
      }
    },
    [clearPlaybackLayer, onActiveDayChange, onPlayingChange],
  )

  // Mount & cleanup dedicated Leaflet layerGroup for playback overlays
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
        // map already removed
      }
      playbackLayerRef.current = null
    }
  }, [map, clearTimers])

  // Stop cleanly if steps change or user manually switches day tabs
  useEffect(() => {
    if (externalStopSignal > 0 && statusRef.current !== 'idle') {
      stopPlayback(false)
    }
  }, [externalStopSignal, stopPlayback])

  useEffect(() => {
    if (statusRef.current !== 'idle') {
      stopPlayback(false)
    }
  }, [steps, stopPlayback])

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

      // Sync map view & camera for this step
      if (step.kind === 'intercity') {
        onActiveDayChange?.('all')
        const bounds = L.latLngBounds(step.path)
        if (reduced) {
          map.fitBounds(bounds, { padding: [56, 56], animate: false })
        } else {
          map.flyToBounds(bounds, { padding: [56, 56], duration: 0.7 })
        }
      } else if (step.kind === 'local') {
        onActiveDayChange?.(step.dayIndex)
        const bounds = L.latLngBounds(step.path)
        if (reduced) {
          map.fitBounds(bounds, { padding: [70, 70], maxZoom: 15, animate: false })
        } else {
          map.flyToBounds(bounds, {
            padding: [70, 70],
            maxZoom: 15,
            duration: 0.7,
          })
        }
      } else {
        onActiveDayChange?.(step.dayIndex)
        if (reduced) {
          map.setView(step.coord, 14, { animate: false })
        } else {
          map.flyTo(step.coord, 14, { duration: 0.65 })
        }
      }

      // Spot-only step: show radar pulse & advance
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
        timerRef.current = window.setTimeout(() => {
          if (statusRef.current === 'playing') {
            runStep(idx + 1, 0)
          }
        }, (reduced ? 1200 : 1600) / speedRef.current)
        return
      }

      const mode = step.kind === 'intercity' ? step.mode : 'walk'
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

      // Reduced motion: show full path + arrival marker immediately, then step cleanly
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

      // Animated progressive trail + rotated moving vehicle marker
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
          html: createVehicleMarkerHtml(mode, initial.headingDeg, color, isDark),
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

          // Smooth ease-in-out curve for cinematic acceleration/landing
          const easedT =
            currentT < 0.5
              ? 2 * currentT * currentT
              : 1 - Math.pow(-2 * currentT + 2, 2) / 2

          const sampled = samplePathAt(step.path, easedT)
          trailLine.setLatLngs(sampled.trail)
          vehicleMarker.setLatLng(sampled.position)
          vehicleMarker.setIcon(
            L.divIcon({
              className: 'custom-playback-vehicle',
              html: createVehicleMarkerHtml(
                mode,
                sampled.headingDeg,
                color,
                isDark,
              ),
              iconSize: [34, 34],
              iconAnchor: [17, 17],
            }),
          )

          if (currentT < 1) {
            rafRef.current = window.requestAnimationFrame(tick)
          } else {
            // Arrival pulse at destination spot/city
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
    [clearPlaybackLayer, isDark, map, onActiveDayChange, steps, stopPlayback],
  )

  function handlePlayOrPause() {
    if (steps.length === 0) {
      return
    }
    if (status === 'playing') {
      clearTimers()
      setStatus('paused')
      return
    }
    if (status === 'paused') {
      setStatus('playing')
      statusRef.current = 'playing'
      runStep(stepIndexRef.current, progressRef.current)
      return
    }
    setStatus('playing')
    statusRef.current = 'playing'
    onPlayingChange?.(true)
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
    setStatus('playing')
    statusRef.current = 'playing'
    onPlayingChange?.(true)
    progressRef.current = 0
    runStep(nextIdx, 0)
  }

  if (steps.length === 0) {
    return null
  }

  const activeStep = steps[stepIndex]
  const modeIcon =
    activeStep?.kind === 'intercity'
      ? activeStep.mode === 'flight'
        ? '✈️'
        : activeStep.mode === 'train'
          ? '🚆'
          : activeStep.mode === 'car'
            ? '🚗'
            : '⛴️'
      : activeStep?.kind === 'local'
        ? '🚶'
        : '📍'

  return (
    <div className="space-y-2.5">
      {/* Compact Controls Row */}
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
                Play Trip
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
          >
            {speed}x
          </button>
        </div>

        <span className="text-[11px] text-[var(--miro-slate)]">
          {status === 'idle'
            ? `${steps.length} animated journey steps`
            : `Step ${stepIndex + 1} / ${steps.length}`}
        </span>
      </div>

      {/* Live Replay HUD Banner */}
      {status !== 'idle' && activeStep && (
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
                  i === stepIndex
                    ? 'w-4 bg-[var(--miro-blue)]'
                    : i < stepIndex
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

3. New Reusable Component: frontend/src/components/plan/PlaneRouteProgressBar.tsx

A clean, reusable animated flight progress bar for GeneratingView.tsx (the ✈️ glides smoothly along the route track from 0% → 100%).
import { Plane } from 'lucide-react'

type Props = {
  percent: number
  isCompleted?: boolean
  isError?: boolean
}

export default function PlaneRouteProgressBar({
  percent,
  isCompleted = false,
  isError = false,
}: Props) {
  const clamped = Math.max(0, Math.min(100, percent))

  return (
    <div className="relative py-2">
      {/* Main Track */}
      <div
        role="progressbar"
        aria-label="Itinerary generation progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        className="h-3 w-full overflow-hidden rounded-full border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)]"
      >
        <div
          className={`h-full rounded-full transition-all duration-500 ease-out ${
            isError
              ? 'bg-[var(--miro-coral)]'
              : isCompleted
                ? 'bg-[var(--miro-success)]'
                : 'bg-gradient-to-r from-[#4262ff] via-[#0fbcb0] to-[#00b473]'
          }`}
          style={{ width: `${clamped}%` }}
        />
      </div>

      {/* Gliding Airplane Indicator */}
      {!isError && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 transition-all duration-500 ease-out"
          style={{ left: `${Math.max(3, Math.min(97, clamped))}%` }}
        >
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-full border-2 bg-[var(--miro-canvas)] shadow-sm ${
              isCompleted
                ? 'border-[var(--miro-success)] text-[var(--miro-success)]'
                : 'border-[var(--miro-blue)] text-[var(--miro-blue)]'
            }`}
          >
            <Plane className="h-3.5 w-3.5 rotate-45" />
          </span>
        </div>
      )}
    </div>
  )
}

4. Clean Integration in TripRouteMap.tsx, GeneratingView.tsx, and styles.css
A. In frontend/src/components/TripRouteMap.tsx:

    Import the reusable modules (and remove the local buildCurvedArcPoints function from TripRouteMap.tsx!):
    import {
  buildCurvedArcPoints,
  buildLocalPathPoints,
  buildTripPlaybackSteps,
  type LatLngTuple,
} from '../utils/mapGeometry'
import TripPlaybackController from './map/TripPlaybackController'

Add playback state & memoized steps:
Tsx

const [stopPlaybackSignal, setStopPlaybackSignal] = useState(0)
const [isReplaying, setIsReplaying] = useState(false)

const playbackSteps = useMemo(
  () => buildTripPlaybackSteps(validPoints, validLegs),
  [validPoints, validLegs],
)

// Stop playback gracefully if user manually clicks a day pill
const handleManualSelectDay = (val: number | 'all') => {
  if (isReplaying) {
    setStopPlaybackSignal((s) => s + 1)
  }
  setDay(val)
}

(Use handleManualSelectDay on <MapDayPill onClick={...} />.)


    Upgrade the static overlays for Idea 2 (flowing dashes + Hotel → Spot local lines + pulsing active pin):

        On flight/vessel polylines, add className: 'miro-map-flow-arc' so dashes gently flow in the travel direction!

        When drawing daily local lines (activeDay !== 'all' || validLegs.length === 0), include the day's hotel as the starting point before spots (Hotel → Spot 1 → Spot 2) and draw with buildLocalPathPoints + className: 'miro-map-local-flow' in teal (#0fbcb0)!

        When activeDay !== 'all' && !isReplaying, add a subtle pulsing radar ring around that day's spot pin(s):
        Tsx

        if (activeDay !== 'all' && !isReplaying && point.kind !== 'hotel') {
          L.marker(coord, {
            interactive: false,
            icon: L.divIcon({
              className: 'custom-focus-radar',
              html: `<div style="position:relative;width:36px;height:36px;display:flex;align-items:center;justify-content:center;"><span class="miro-pin-radar" style="border-color:${isDark ? '#7c92ff' : '#4262ff'};"></span></div>`,
              iconSize: [36, 36],
              iconAnchor: [18, 18],
            }),
          }).addTo(group)
        }

        Also skip fitBounds / flyTo in the static overlay useEffect while isReplaying is true so the static layer never fights TripPlaybackController's camera!

    Mount <TripPlaybackController /> right above the map canvas:
    Tsx

    {ready && mapInstance.current && playbackSteps.length > 0 && (
      <TripPlaybackController
        map={mapInstance.current}
        steps={playbackSteps}
        isDark={isDark}
        externalStopSignal={stopPlaybackSignal}
        onActiveDayChange={setDay}
        onPlayingChange={setIsReplaying}
      />
    )}

B. In frontend/src/views/GeneratingView.tsx:

Import PlaneRouteProgressBar and swap out the plain progress bar <div role="progressbar">...</div> with:
Tsx

import PlaneRouteProgressBar from '../components/plan/PlaneRouteProgressBar'

Tsx

<PlaneRouteProgressBar
  percent={progress.percent}
  isCompleted={isCompletedReady}
  isError={Boolean(errorMessage)}
/>

C. In frontend/src/styles.css:

Add these lightweight CSS animations (automatically disabled under your existing @media (prefers-reduced-motion: reduce) rule):
CSS

/* Directional flowing dashes along inter-city flight arcs & Hotel -> Spot paths */
@keyframes miro-dash-flow {
  from {
    stroke-dashoffset: 26;
  }
  to {
    stroke-dashoffset: 0;
  }
}

.miro-map-flow-arc {
  animation: miro-dash-flow 1.4s linear infinite;
}

.miro-map-local-flow {
  animation: miro-dash-flow 1.8s linear infinite;
}

/* Expanding arrival / focused-pin radar ring */
@keyframes miro-pin-radar-pulse {
  0% {
    transform: scale(0.5);
    opacity: 0.9;
  }
  100% {
    transform: scale(2.1);
    opacity: 0;
  }
}

.miro-pin-radar {
  position: absolute;
  inset: 0;
  border-radius: 999px;
  border-width: 2.5px;
  border-style: solid;
  animation: miro-pin-radar-pulse 1.3s cubic-bezier(0.2, 0.7, 0.2, 1) infinite;
}

@media (prefers-reduced-motion: reduce) {
  .miro-map-flow-arc,
  .miro-map-local-flow,
  .miro-pin-radar {
    animation: none !important;
  }
}