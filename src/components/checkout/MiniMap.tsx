'use client'

// The small map beside the checkout's address field: the pin when there is one, otherwise the
// area the address resolved to. Only a picture: it takes no clicks (the form lays its own button
// over it), and it is loaded lazily by DeliveryQuickForm once the address block is on screen.
// Nothing here may hold the form up: a failed import, tile or lookup leaves the box as it was.

import { useEffect, useRef } from 'react'
import 'leaflet/dist/leaflet.css'

export interface MiniMapProps {
  pin: { lat: number; lng: number } | null
  /** The resolved place, used to centre the map while there is no pin. */
  municipality?: string
  district?: string
  /** Known coordinates of that place, when the address data has them (no lookup is made then). */
  areaCentre?: { lat: number; lng: number } | null
  /** Class of the pin icon; it is drawn in the current text colour. */
  pinClassName: string
}

// Kathmandu Durbar Square, the same starting point as MapPicker.
const DEFAULT_CENTRE: [number, number] = [27.7044, 85.3074]
const DEFAULT_ZOOM = 11
const AREA_ZOOM = 12
const PIN_ZOOM = 16
const LOOKUP_DELAY_MS = 400

/** Place name -> centre, for the page's lifetime: the same city is asked for once. */
const centres = new Map<string, [number, number] | null>()

// A pin with a hole, in the current colour: no image set to fetch for a thumbnail.
const PIN_HTML = '<svg viewBox="0 0 24 32" width="24" height="32" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
  + '<path fill="currentColor" fill-rule="evenodd" d="M12 0C5.4 0 0 5.4 0 12c0 8.5 12 20 12 20s12-11.5 12-20C24 5.4 18.6 0 12 0zm0 7.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9z"/></svg>'

export default function MiniMap({ pin, municipality, district, areaCentre, pinClassName }: MiniMapProps) {
  const boxRef = useRef<HTMLDivElement>(null)
  // Leaflet's types are not pulled in for this small surface (as in MapPicker).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const leaflet = useRef<any>(null)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mapRef = useRef<any>(null)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const markerRef = useRef<any>(null)
  // What the map should show now; read by the init once Leaflet has loaded.
  const want = useRef<() => void>(() => {})

  const pinLat = pin?.lat, pinLng = pin?.lng
  const areaLat = areaCentre?.lat, areaLng = areaCentre?.lng

  useEffect(() => {
    let cancelled = false
    const ctrl = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined

    const show = (centre: [number, number], zoom: number, marker: boolean) => {
      const L = leaflet.current, map = mapRef.current
      if (cancelled || !L || !map) return
      map.setView(centre, zoom, { animate: false })
      if (!marker) {
        markerRef.current?.remove()
        markerRef.current = null
      } else if (markerRef.current) {
        markerRef.current.setLatLng(centre)
      } else {
        const icon = L.divIcon({ html: PIN_HTML, iconSize: [24, 32], iconAnchor: [12, 32], className: pinClassName })
        markerRef.current = L.marker(centre, { icon, interactive: false, keyboard: false }).addTo(map)
      }
    }

    // apply() runs again when the map is ready and whenever the box changes size: the place is
    // looked up once per effect, and never before there is a map to show it on.
    let asked = false
    const apply = () => {
      if (!mapRef.current) return
      if (pinLat !== undefined && pinLng !== undefined) return show([pinLat, pinLng], PIN_ZOOM, true)
      if (areaLat !== undefined && areaLng !== undefined) return show([areaLat, areaLng], AREA_ZOOM, false)
      const q = [municipality, district].filter(Boolean).join(', ')
      if (!q) return show(DEFAULT_CENTRE, DEFAULT_ZOOM, false)
      const known = centres.get(q)
      if (known !== undefined) return show(known ?? DEFAULT_CENTRE, known ? AREA_ZOOM : DEFAULT_ZOOM, false)
      // The same lookup MapPicker centres with (the server caches it). The marker goes at once.
      markerRef.current?.remove()
      markerRef.current = null
      if (asked) return
      asked = true
      timer = setTimeout(async () => {
        try {
          const res = await fetch(`/api/geocode/search?${new URLSearchParams({ q, limit: '1' })}`, { signal: ctrl.signal })
          if (!res.ok) return
          const data = await res.json() as { results?: { lat: number; lon: number }[] }
          const hit = data.results?.[0]
          const centre: [number, number] | null = hit && Number.isFinite(hit.lat) && Number.isFinite(hit.lon) ? [hit.lat, hit.lon] : null
          centres.set(q, centre)
          if (centre) show(centre, AREA_ZOOM, false)
        } catch { /* aborted, offline or the geocoder is down: the map stays where it is */ }
      }, LOOKUP_DELAY_MS)
    }

    want.current = apply
    apply()
    return () => { cancelled = true; ctrl.abort(); if (timer) clearTimeout(timer) }
  }, [pinLat, pinLng, areaLat, areaLng, municipality, district, pinClassName])

  useEffect(() => {
    let cancelled = false
    async function init() {
      const L = (await import('leaflet')).default
      if (cancelled || !boxRef.current) return
      const map = L.map(boxRef.current, {
        center: DEFAULT_CENTRE, zoom: DEFAULT_ZOOM,
        // A picture only: the form's own button opens the full picker.
        dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false,
        touchZoom: false, zoomControl: false, attributionControl: false,
      })
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map)
      leaflet.current = L
      mapRef.current = map
      want.current()
      // The box changes size with the page (beside the fields on wide screens, under them on phones).
      if (typeof ResizeObserver !== 'undefined') {
        sizes = new ResizeObserver(() => { if (!cancelled) { map.invalidateSize(); want.current() } })
        sizes.observe(boxRef.current)
      }
    }
    let sizes: ResizeObserver | undefined
    init().catch(() => { /* no map: the box keeps its plain background and its button */ })
    return () => {
      cancelled = true
      sizes?.disconnect()
      mapRef.current?.remove()
      mapRef.current = null
      markerRef.current = null
      leaflet.current = null
    }
  }, [])

  // Its own layer under the form's button: Leaflet's panes carry z-indexes of their own, and its
  // stylesheet sets the container's position, so the box that is measured sits inside this one.
  return (
    <div aria-hidden="true" style={{ position: 'absolute', inset: 0, zIndex: 0, isolation: 'isolate', pointerEvents: 'none' }}>
      <div ref={boxRef} style={{ width: '100%', height: '100%' }} />
    </div>
  )
}
