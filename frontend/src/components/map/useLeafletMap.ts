import { useCallback, useEffect, useRef, useState } from 'react'
import type { LatLngTuple } from '../../utils/mapGeometry'
import { prefersReducedMotion } from '../../utils/motion'
import {
  CARTO_ATTRIBUTION,
  CARTO_DARK_URL,
  CARTO_LIGHT_URL,
  detectDarkMode,
  ensureLeafletAssets,
} from './mapUtils'

type Options = {
  hasMapData: boolean
  initialCenter?: LatLngTuple
}

export function useLeafletMap({ hasMapData, initialCenter }: Options) {
  const mapContainer = useRef<HTMLDivElement | null>(null)
  const mapInstance = useRef<any>(null)
  const tileLayerRef = useRef<any>(null)
  const appliedTileThemeRef = useRef<boolean | null>(null)
  const overlayLayer = useRef<any>(null)
  const hasFittedInitialView = useRef(false)
  const initialCenterRef = useRef(initialCenter)
  initialCenterRef.current = initialCenter

  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [isDark, setIsDark] = useState<boolean>(detectDarkMode)

  // Track system / class theme changes
  useEffect(() => {
    if (
      typeof document === 'undefined' ||
      typeof MutationObserver === 'undefined'
    ) {
      return
    }
    const root = document.documentElement
    const observer = new MutationObserver(() => {
      setIsDark(root.classList.contains('dark'))
    })
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  const destroyMapInstance = useCallback(() => {
    if (mapInstance.current) {
      mapInstance.current.remove()
      mapInstance.current = null
      tileLayerRef.current = null
      appliedTileThemeRef.current = null
      overlayLayer.current = null
      hasFittedInitialView.current = false
    }
  }, [])

  // Initialize Leaflet
  useEffect(() => {
    if (!hasMapData) {
      destroyMapInstance()
      setReady(false)
      return
    }
    let cancelled = false

    async function initLeaflet() {
      const container = mapContainer.current
      if (!container) return
      try {
        setLoadError('')
        await ensureLeafletAssets()
        if (cancelled || !window.L || !mapContainer.current) return

        if (!mapInstance.current) {
          const center = initialCenterRef.current ?? [48.8566, 2.3522]
          const reduced = prefersReducedMotion()
          const map = window.L.map(container, {
            center,
            zoom: 4,
            zoomControl: true,
            scrollWheelZoom: false,
            zoomAnimation: !reduced,
            markerZoomAnimation: !reduced,
          })
          const initialDark = detectDarkMode()
          tileLayerRef.current = window.L.tileLayer(
            initialDark ? CARTO_DARK_URL : CARTO_LIGHT_URL,
            { attribution: CARTO_ATTRIBUTION, maxZoom: 20 },
          ).addTo(map)
          appliedTileThemeRef.current = initialDark
          overlayLayer.current = window.L.layerGroup().addTo(map)
          mapInstance.current = map
          hasFittedInitialView.current = false
        }
        setReady(true)
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error
              ? err.message
              : 'Interactive map tiles are currently unavailable.',
          )
        }
      }
    }

    void initLeaflet()
    return () => {
      cancelled = true
      destroyMapInstance()
      setReady(false)
    }
  }, [destroyMapInstance, hasMapData])

  // Swap tile layers when theme changes
  useEffect(() => {
    if (!ready || !window.L || !mapInstance.current || !tileLayerRef.current) {
      return
    }
    if (appliedTileThemeRef.current === isDark) return

    const nextUrl = isDark ? CARTO_DARK_URL : CARTO_LIGHT_URL
    if (typeof tileLayerRef.current.setUrl === 'function') {
      tileLayerRef.current.setUrl(nextUrl)
    } else {
      mapInstance.current.removeLayer(tileLayerRef.current)
      tileLayerRef.current = window.L.tileLayer(nextUrl, {
        attribution: CARTO_ATTRIBUTION,
        maxZoom: 20,
      }).addTo(mapInstance.current)
    }
    appliedTileThemeRef.current = isDark
  }, [isDark, ready])

  // Handle container resize
  useEffect(() => {
    if (!ready || !mapContainer.current || !mapInstance.current) return
    const map = mapInstance.current
    const timer = window.setTimeout(() => map.invalidateSize(), 60)

    if (typeof ResizeObserver === 'undefined') {
      return () => window.clearTimeout(timer)
    }
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(mapContainer.current)
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
    }
  }, [ready])

  return {
    mapContainer,
    mapInstance,
    overlayLayer,
    hasFittedInitialView,
    ready,
    loadError,
    isDark,
  }
}
