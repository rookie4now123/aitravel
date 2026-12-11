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
  kind?: 'spot' | 'hotel' | 'meal'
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
 * Generate a smooth quadratic Bezier arc between two lat/lng coordinates.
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
 * Compute clockwise compass bearing (0 deg = North/Up, 90 deg = East/Right) on Web Mercator,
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
 * Sample a point, tangent heading, and progressive trail slice along `path` at t in [0, 1].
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
 * Build a chronological door-to-door playback sequence interleaving inter-city legs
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
    const spots = dayPoints.filter((p) => (p.kind ?? 'spot') === 'spot')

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

  validLegs.forEach((leg, idx) => {
    if (!usedLegIndexes.has(idx)) {
      pushLegStep(leg, idx)
    }
  })

  return steps
}
