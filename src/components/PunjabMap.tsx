import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { AQI_CATEGORIES, categoryFor } from '@/lib/aqi'
import { fmtNumber } from '@/lib/format'
import { EmptyState } from '@/components/ui/States'

export interface MapPoint {
  id: string
  name: string
  lat: number
  lng: number
  /** US AQI, or null while data is loading / unavailable (the marker is drawn neutral grey). */
  aqi: number | null
}

/**
 * Standard OpenStreetMap raster tiles. No API key, no commercial basemap CDN, and no
 * "API KEY REQUIRED" watermark. Attribution is required by the OSM tile usage policy.
 */
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
// OSM requires web clients to identify the originating site. Set this on every
// tile image as well as at the HTTP-header level so a future hosting-header
// regression cannot silently turn the basemap into OSM's 403r blocked tiles.
const TILE_REFERRER_POLICY = 'strict-origin-when-cross-origin' as const

/** If no tile has loaded after this long, show the user-facing tile-error notice. */
const TILE_TIMEOUT_MS = 8000
const NEUTRAL_COLOR = '#8a948d'

function shortName(name: string): string {
  return name.replace('Dera Ghazi Khan', 'DG Khan')
}

/**
 * Real interactive map (Leaflet + OpenStreetMap tiles) with a labelled circle marker per
 * division, sized and coloured by CAMS model US AQI. Selecting a marker opens the division
 * detail page.
 *
 * Robustness notes:
 * - The map container is ALWAYS mounted. (Previously it was unmounted when a search matched no
 *   divisions, which left Leaflet attached to a dead element so the map never came back.)
 * - The basemap is plain OpenStreetMap — no key and no commercial tile service. In dark mode the
 *   tile pane is subtly inverted; markers and labels live in separate panes so they stay legible.
 * - Works without AQI data: markers are drawn neutral grey with just the division name.
 * - A visible notice appears if tiles cannot be loaded; markers and labels keep working.
 * - Permanent labels are de-cluttered: the highest-AQI divisions keep their labels where labels
 *   would collide, and every label reappears as the user zooms in.
 * - Legend sits below the map (not on top of it) so it never hides markers or zoom controls.
 */
export function PunjabMap({
  points,
  onSelect,
  theme,
  height = 440,
}: {
  points: MapPoint[]
  onSelect: (cityId: string) => void
  theme: 'light' | 'dark'
  height?: number
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const tileRef = useRef<L.TileLayer | null>(null)
  const markersRef = useRef<L.LayerGroup | null>(null)
  const retryTilesRef = useRef<() => void>(() => {})
  const selectRef = useRef(onSelect)
  const themeRef = useRef(theme)
  selectRef.current = onSelect
  themeRef.current = theme

  const [tilesFailed, setTilesFailed] = useState(false)

  // Create the map once (the container is always in the DOM).
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const map = L.map(container, {
      center: [31.2, 73.2],
      zoom: 7,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      scrollWheelZoom: false,
      // On touch screens a one-finger drag should scroll the page, not get trapped by the map.
      // Pinch-zoom and the +/- buttons still work.
      dragging: !L.Browser.mobile,
      attributionControl: true,
    })
    mapRef.current = map
    markersRef.current = L.layerGroup().addTo(map)
    if (import.meta.env.DEV) {
      // Dev-only handle for browser-based verification.
      ;(window as unknown as Record<string, unknown>).__agPunjabMap = map
    }

    let disposed = false
    let timer: number | undefined
    let token = 0

    const mountTiles = () => {
      if (disposed) return
      const myToken = (token += 1)
      window.clearTimeout(timer)
      tileRef.current?.remove()
      setTilesFailed(false)

      let loaded = 0
      let errored = 0
      const isCurrent = () => !disposed && token === myToken

      const layer = L.tileLayer(TILE_URL, {
        attribution: ATTRIBUTION,
        maxZoom: 19,
        referrerPolicy: TILE_REFERRER_POLICY,
        // NOTE: no `detectRetina` — standard OSM tiles are 256px; requesting @2x would use a
        // different, unsupported URL shape.
      })
      layer.on('tileload', () => {
        if (!isCurrent()) return
        loaded += 1
        window.clearTimeout(timer)
        setTilesFailed(false)
      })
      layer.on('tileerror', () => {
        if (!isCurrent()) return
        errored += 1
        if (loaded === 0 && errored >= 4) {
          window.clearTimeout(timer)
          setTilesFailed(true)
        }
      })
      layer.addTo(map)
      tileRef.current = layer
      container.classList.toggle('ag-tiles-invert', themeRef.current === 'dark')
      timer = window.setTimeout(() => {
        if (isCurrent() && loaded === 0) setTilesFailed(true)
      }, TILE_TIMEOUT_MS)
    }

    retryTilesRef.current = mountTiles
    mountTiles()

    // Keep Leaflet in sync when the card is resized (sidebar toggle, window resize, orientation).
    const observer = new ResizeObserver(() => {
      if (!disposed) map.invalidateSize({ animate: false })
    })
    observer.observe(container)
    const raf = requestAnimationFrame(() => map.invalidateSize({ animate: false }))

    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
      observer.disconnect()
      map.remove()
      mapRef.current = null
      tileRef.current = null
      markersRef.current = null
    }
  }, [])

  // Theme changes never swap the tile URL — OSM has one style, so dark mode is a CSS filter.
  useEffect(() => {
    containerRef.current?.classList.toggle('ag-tiles-invert', theme === 'dark')
  }, [theme])

  // Rebuild markers and their permanent labels when data changes.
  useEffect(() => {
    const group = markersRef.current
    const map = mapRef.current
    if (!group || !map) return
    group.clearLayers()

    const entries: { marker: L.CircleMarker; aqi: number | null }[] = []

    for (const p of points) {
      const hasAqi = typeof p.aqi === 'number' && Number.isFinite(p.aqi)
      const cat = hasAqi ? categoryFor(p.aqi as number) : null
      const radius = hasAqi ? 7 + Math.min(7, (p.aqi as number) / 50) : 8
      const marker = L.circleMarker([p.lat, p.lng], {
        radius,
        color: '#ffffff',
        weight: 2,
        fillColor: cat ? cat.color : NEUTRAL_COLOR,
        fillOpacity: cat ? 0.85 : 0.6,
      })
      const label = shortName(p.name)
      const base = hasAqi
        ? `<strong>${label}</strong> <span class="ag-map-aqi">${fmtNumber(p.aqi as number)}</span>`
        : `<strong>${label}</strong>`
      // Permanent labels keep the map readable even if the basemap tiles never load. Placement
      // is adjusted below so crowded labels do not sit on top of each other.
      marker.bindTooltip(base, {
        permanent: true,
        direction: 'bottom',
        offset: [0, radius + 1],
        opacity: 1,
        className: 'ag-map-label',
      })
      marker.on('click', () => selectRef.current(p.id))
      marker.addTo(group)
      entries.push({ marker, aqi: hasAqi ? (p.aqi as number) : null })
    }

    /**
     * Hide labels that overlap a higher-priority label. The most polluted divisions keep their
     * labels first; every label is restored on hover and reappears naturally as the map zooms in.
     * Labels live in Leaflet's tooltip pane, so this never hides a marker.
     */
    const declutter = () => {
      const sorted = [...entries].sort((a, b) => (b.aqi ?? -1) - (a.aqi ?? -1))
      const placed: DOMRect[] = []
      for (const { marker } of sorted) {
        const el = marker.getTooltip()?.getElement()
        if (!el) continue
        el.style.opacity = '1'
        const r = el.getBoundingClientRect()
        if (r.width === 0 || r.height === 0) continue
        const collides = placed.some(
          (s) => !(r.right <= s.left || r.left >= s.right || r.bottom <= s.top || r.top >= s.bottom),
        )
        if (collides) el.style.opacity = '0'
        else placed.push(r)
      }
    }

    for (const { marker } of entries) {
      const content = marker.getTooltip()?.getContent()
      const base = typeof content === 'string' ? content : ''
      const aqi = entries.find((e) => e.marker === marker)?.aqi
      const cat = typeof aqi === 'number' ? categoryFor(aqi) : null
      marker.on('mouseover', () => {
        const el = marker.getTooltip()?.getElement()
        if (el) el.style.opacity = '1'
        if (cat) {
          marker.setTooltipContent(
            `${base}<br/><span class="ag-map-cat">${cat.label}</span>`,
          )
        }
      })
      marker.on('mouseout', () => {
        if (base) marker.setTooltipContent(base)
        requestAnimationFrame(declutter)
      })
    }

    const raf = requestAnimationFrame(declutter)
    map.on('zoomend moveend', declutter)
    return () => {
      cancelAnimationFrame(raf)
      map.off('zoomend moveend', declutter)
    }
  }, [points])

  // Fit the view whenever the set of visible divisions changes.
  const fitKey = points.map((p) => p.id).join(',')
  useEffect(() => {
    const map = mapRef.current
    if (!map || points.length === 0) return
    if (points.length === 1) {
      map.setView([points[0].lat, points[0].lng], 9, { animate: false })
      return
    }
    const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number]))
    map.fitBounds(bounds.pad(0.08), { animate: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey])

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="relative">
        <div ref={containerRef} style={{ height }} aria-label="Interactive map of Punjab division air quality" />
        {points.length === 0 && (
          <div className="absolute inset-0 z-[500] flex items-center justify-center bg-surface/85 backdrop-blur-[1px]">
            <EmptyState
              title="No divisions match your search"
              description="Clear the search box to see all ten divisions on the map."
              className="py-6"
            />
          </div>
        )}
      </div>

      {tilesFailed && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface2/70 px-3 py-2 text-[11.5px] leading-relaxed text-muted"
        >
          <span>
            Basemap tiles could not be loaded (check your internet connection). Division markers
            and labels still work.
          </span>
          <button
            type="button"
            onClick={() => retryTilesRef.current()}
            className="rounded-md border border-border px-2 py-1 text-[11px] font-medium text-ink hover:border-border-strong"
          >
            Retry tiles
          </button>
        </div>
      )}

      {/* Legend lives below the map so it never covers markers or the zoom buttons. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border bg-surface px-3 py-2.5">
        <span className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">US AQI</span>
        {AQI_CATEGORIES.map((c) => (
          <span key={c.key} className="inline-flex items-center gap-1.5 text-[11px] text-muted">
            <span className="size-2 rounded-full" style={{ backgroundColor: c.color }} aria-hidden="true" />
            <span className="text-ink">{c.short}</span>
            <span className="tnum text-faint">{c.range}</span>
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5 text-[11px] text-faint">
          <span className="size-2 rounded-full" style={{ backgroundColor: NEUTRAL_COLOR }} aria-hidden="true" />
          No data
        </span>
      </div>
      <p className="border-t border-border bg-surface px-3 py-1.5 text-[10.5px] text-faint">
        Markers show CAMS model US AQI for each division HQ grid cell — not station measurements.
      </p>
    </div>
  )
}
