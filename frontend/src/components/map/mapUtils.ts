import { API_BASE_URL } from '../../services/api'

export interface TripMapPoint {
  key: string
  dayIndex: number
  city?: string | null
  date: string
  theme: string
  name: string
  address: string
  latitude: number | null | undefined
  longitude: number | null | undefined
  poiId?: string | null
  imageUrl?: string | null
  description: string
  kind?: 'spot' | 'hotel' | 'meal'
}

declare global {
  interface Window {
    L?: any
  }
}

export const TILE_API_BASE = API_BASE_URL.replace(/\/+$/, '')
export const CARTO_LIGHT_URL = `${TILE_API_BASE}/maps/tiles/voyager/{z}/{x}/{y}{r}.png`
export const CARTO_DARK_URL = `${TILE_API_BASE}/maps/tiles/dark_all/{z}/{x}/{y}{r}.png`
export const LEAFLET_CSS_SRI =
  'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY='
export const LEAFLET_JS_SRI =
  'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo='
export const CARTO_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'

let leafletLoadPromise: Promise<void> | null = null

export function ensureLeafletAssets(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Map renders in browser only.'))
  }
  if (window.L) {
    return Promise.resolve()
  }
  if (leafletLoadPromise) {
    return leafletLoadPromise
  }

  leafletLoadPromise = new Promise((resolve, reject) => {
    if (!document.querySelector('link[data-leaflet-css="true"]')) {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'
      link.integrity = LEAFLET_CSS_SRI
      link.crossOrigin = 'anonymous'
      link.dataset.leafletCss = 'true'
      document.head.appendChild(link)
    }

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[data-leaflet-js="true"]',
    )
    if (existingScript) {
      existingScript.addEventListener('load', () => resolve(), { once: true })
      existingScript.addEventListener(
        'error',
        () => {
          existingScript.remove()
          leafletLoadPromise = null
          reject(new Error('Failed to load Leaflet map library.'))
        },
        { once: true },
      )
      return
    }

    const script = document.createElement('script')
    script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
    script.integrity = LEAFLET_JS_SRI
    script.crossOrigin = 'anonymous'
    script.async = true
    script.dataset.leafletJs = 'true'
    script.onload = () => resolve()
    script.onerror = () => {
      script.remove()
      leafletLoadPromise = null
      reject(new Error('Failed to load Leaflet map library.'))
    }
    document.head.appendChild(script)
  })

  return leafletLoadPromise
}

export function buildPopupElement(
  titleText: string,
  metaText: string,
  subText: string,
  lat: number,
  lng: number,
): HTMLElement {
  const wrap = document.createElement('div')
  wrap.style.maxWidth = '230px'
  wrap.style.fontFamily =
    "'Roobert PRO', 'Plus Jakarta Sans', -apple-system, sans-serif"
  wrap.style.fontSize = '12px'
  wrap.style.lineHeight = '1.4'
  wrap.style.color = 'var(--miro-ink)'

  const title = document.createElement('div')
  title.style.fontWeight = '600'
  title.style.marginBottom = '2px'
  title.style.color = 'var(--miro-ink-deep)'
  title.textContent = titleText
  wrap.appendChild(title)

  if (metaText) {
    const meta = document.createElement('div')
    meta.style.color = 'var(--miro-slate)'
    meta.style.marginBottom = '2px'
    meta.textContent = metaText
    wrap.appendChild(meta)
  }

  if (subText) {
    const sub = document.createElement('div')
    sub.style.color = 'var(--miro-steel)'
    sub.style.marginBottom = '4px'
    sub.textContent = subText
    wrap.appendChild(sub)
  }

  const link = document.createElement('a')
  link.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${titleText} ${lat},${lng}`,
  )}`
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.style.color = 'var(--miro-blue)'
  link.style.fontWeight = '600'
  link.textContent = 'Open in Google Maps ↗'
  wrap.appendChild(link)

  return wrap
}

export function detectDarkMode(): boolean {
  if (typeof document === 'undefined') {
    return false
  }
  return document.documentElement.classList.contains('dark')
}

export function prepareDisplayPins(
  points: TripMapPoint[],
): Array<TripMapPoint & { displayLat: number; displayLng: number }> {
  const seenHotels = new Set<string>()
  const coordCounts = new Map<string, number>()
  const result: Array<
    TripMapPoint & { displayLat: number; displayLng: number }
  > = []

  for (const point of points) {
    const lat = point.latitude as number
    const lng = point.longitude as number
    if (point.kind === 'hotel') {
      const hotelKey = `${point.name.trim().toLowerCase()}-${lat.toFixed(4)}-${lng.toFixed(4)}`
      if (seenHotels.has(hotelKey)) {
        continue
      }
      seenHotels.add(hotelKey)
    }
    const coordKey = `${lat.toFixed(4)},${lng.toFixed(4)}`
    const overlapCount = coordCounts.get(coordKey) ?? 0
    coordCounts.set(coordKey, overlapCount + 1)

    if (overlapCount === 0) {
      result.push({ ...point, displayLat: lat, displayLng: lng })
    } else {
      const angle = overlapCount * 1.4
      const radius = 0.00045 * Math.ceil(overlapCount / 2)
      result.push({
        ...point,
        displayLat: lat + Math.sin(angle) * radius,
        displayLng: lng + Math.cos(angle) * radius,
      })
    }
  }
  return result
}
