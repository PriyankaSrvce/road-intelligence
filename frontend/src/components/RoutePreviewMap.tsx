import { useEffect, useRef } from 'react'
import * as maplibregl from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { GpsTrackPreview } from '../types'
import { MAP_TILE_CONFIGS } from '../config/mapTiles'

const TRACK_PALETTE = ['#2563EB', '#0891B2', '#16A34A', '#D97706', '#DC2626', '#7C3AED']

interface RoutePreviewMapProps {
  tracks: GpsTrackPreview[]
  bounds: { min_lat: number; max_lat: number; min_lon: number; max_lon: number } | null
}

export default function RoutePreviewMap({ tracks, bounds }: RoutePreviewMapProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const readyRef = useRef(false)

  useEffect(() => {
    const el = containerRef.current
    if (!el || mapRef.current) return

    maplibregl.setWorkerUrl(maplibreWorkerUrl)

    const map = new maplibregl.Map({
      container: el,
      style: {
        version: 8,
        sources: {
          'osm-streets': {
            type: 'raster',
            tiles: MAP_TILE_CONFIGS.streets.streetTiles!,
            tileSize: 256,
            maxzoom: 19,
            attribution: MAP_TILE_CONFIGS.streets.attribution,
          },
        },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': '#EEF2F7' } },
          { id: 'streets', type: 'raster', source: 'osm-streets' },
        ],
      },
      center: [77.56, 12.94],
      zoom: 12,
      attributionControl: false,
    })

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')

    map.on('load', () => {
      map.addSource('preview-tracks', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      })
      map.addSource('preview-points', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      })

      map.addLayer({
        id: 'preview-tracks-casing',
        type: 'line',
        source: 'preview-tracks',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#FFFFFF', 'line-width': 7, 'line-opacity': 0.9 },
      })
      map.addLayer({
        id: 'preview-tracks-line',
        type: 'line',
        source: 'preview-tracks',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['coalesce', ['get', 'color'], '#2563EB'],
          'line-width': 4,
        },
      })
      map.addLayer({
        id: 'preview-endpoints',
        type: 'circle',
        source: 'preview-points',
        paint: {
          'circle-radius': 6,
          'circle-color': ['coalesce', ['get', 'color'], '#16A34A'],
          'circle-stroke-color': '#FFFFFF',
          'circle-stroke-width': 2,
        },
      })
      readyRef.current = true
    })

    mapRef.current = map
    return () => {
      readyRef.current = false
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const sync = () => {
      const lineSrc = map.getSource('preview-tracks') as maplibregl.GeoJSONSource | undefined
      const ptSrc = map.getSource('preview-points') as maplibregl.GeoJSONSource | undefined
      if (!lineSrc || !ptSrc) return

      const lineFeatures = tracks.map((t, idx) => ({
        type: 'Feature' as const,
        properties: { color: TRACK_PALETTE[idx % TRACK_PALETTE.length], name: t.original_filename },
        geometry: t.geojson.geometry,
      }))

      const endpointFeatures: Array<{
        type: 'Feature'
        properties: { color: string }
        geometry: { type: 'Point'; coordinates: [number, number] }
      }> = []

      tracks.forEach((t, idx) => {
        const color = TRACK_PALETTE[idx % TRACK_PALETTE.length]
        const geom = t.geojson.geometry
        if (geom.type === 'LineString' && Array.isArray(geom.coordinates) && geom.coordinates.length > 0) {
          const coords = geom.coordinates as [number, number][]
          endpointFeatures.push({
            type: 'Feature',
            properties: { color: '#16A34A' },
            geometry: { type: 'Point', coordinates: coords[0] },
          })
          endpointFeatures.push({
            type: 'Feature',
            properties: { color },
            geometry: { type: 'Point', coordinates: coords[coords.length - 1] },
          })
        }
      })

      lineSrc.setData({ type: 'FeatureCollection', features: lineFeatures as GeoJSON.Feature[] })
      ptSrc.setData({ type: 'FeatureCollection', features: endpointFeatures })

      if (bounds) {
        map.fitBounds(
          [
            [bounds.min_lon, bounds.min_lat],
            [bounds.max_lon, bounds.max_lat],
          ],
          { padding: 36, maxZoom: 16, duration: 450 }
        )
      }
    }

    if (readyRef.current) {
      sync()
    } else {
      map.once('load', sync)
    }
  }, [tracks, bounds])

  return (
    <div className="relative w-full h-64 rounded-lg overflow-hidden border border-[#E2E8F0] bg-[#EEF2F7]">
      <div ref={containerRef} className="absolute inset-0 w-full h-full" />
      {tracks.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#F8FAFC]/85 text-xs text-[#64748B] pointer-events-none">
          Upload .gpx or .txt GPS tracks to preview route geometry before processing
        </div>
      )}
    </div>
  )
}
