import { useEffect, useMemo, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import {
  AlertTriangle,
  ArrowRight,
  Box,
  Compass,
  Download,
  ExternalLink,
  Flag,
  Flame,
  Layers,
  LocateFixed,
  MapPin,
  Maximize2,
  Minimize2,
  Navigation,
  Pause,
  Play,
  Route as RouteIcon,
  Satellite,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import type {
  FieldDetection,
  FieldRouteResponse,
  FieldSummary,
  GisScopeResponse,
  SegmentDetailResponse,
} from '../types'
import {
  bandStyle,
  classCode,
  classColor,
  cx,
  downloadBlob,
  formatClassLabel,
  formatClassShort,
  formatUtcToIst,
} from '../lib/utils'
import { MAP_TILE_CONFIGS, type MapBasemapId } from '../config/mapTiles'
import { getFieldGisScope, getFieldSegmentDetail } from '../services/api'

interface MapViewProps {
  summary: FieldSummary | null
  route: FieldRouteResponse | null
  detections: FieldDetection[]
  selectedDetectionId: string | null
  onSelectDetectionId: (id: string | null) => void
  onOpenInExplorer: (id: string) => void
  onOpenInPotholeIntelligence?: (id: string) => void
  onFlagWorkOrder: (id: string) => void
  flaggedIds: Set<string>
  selectedAreaId?: string
  selectedSurveyId?: string
  onChangeAreaId?: (areaId: string) => void
  onChangeSurveyId?: (surveyId: string) => void
  inspectionScope?: {
    inspectionId: string
    name: string
    onClear: () => void
  } | null
}

type InspectorTab = 'detection' | 'segment'
type FramePreviewMode = 'annotated' | 'original' | 'split'

interface SearchHit {
  id: string
  label: string
  sublabel: string
  kind: 'detection' | 'segment' | 'osm_place'
  lat: number
  lon: number
}

function createMarkerIcon(
  shape: 'pothole' | 'alligator_crack' | 'longitudinal_crack' | 'transverse_crack',
  fill: string
): ImageData {
  const size = 40
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const cxp = size / 2
  const cyp = size / 2

  ctx.clearRect(0, 0, size, size)
  ctx.lineWidth = 3
  ctx.strokeStyle = '#FFFFFF'
  ctx.fillStyle = fill

  if (shape === 'pothole') {
    ctx.beginPath()
    ctx.arc(cxp, cyp, 13, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(cxp, cyp, 5.5, 0, Math.PI * 2)
    ctx.fillStyle = '#FFFFFF'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(cxp, cyp, 2.8, 0, Math.PI * 2)
    ctx.fillStyle = '#7F1D1D'
    ctx.fill()
  } else if (shape === 'alligator_crack') {
    ctx.beginPath()
    ctx.moveTo(cxp, cyp - 14)
    ctx.lineTo(cxp + 14, cyp)
    ctx.lineTo(cxp, cyp + 14)
    ctx.lineTo(cxp - 14, cyp)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.strokeStyle = '#FFFFFF'
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.moveTo(cxp - 5, cyp)
    ctx.lineTo(cxp + 5, cyp)
    ctx.moveTo(cxp, cyp - 5)
    ctx.lineTo(cxp, cyp + 5)
    ctx.stroke()
  } else if (shape === 'longitudinal_crack') {
    const w = 16
    const h = 26
    const x = cxp - w / 2
    const y = cyp - h / 2
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, 6)
    ctx.fill()
    ctx.stroke()
    ctx.strokeStyle = '#FFFFFF'
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.moveTo(cxp, cyp - 7)
    ctx.lineTo(cxp, cyp + 7)
    ctx.stroke()
  } else {
    ctx.beginPath()
    ctx.moveTo(cxp, cyp - 13)
    ctx.lineTo(cxp + 13, cyp + 11)
    ctx.lineTo(cxp - 13, cyp + 11)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.strokeStyle = '#FFFFFF'
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.moveTo(cxp - 6, cyp + 4)
    ctx.lineTo(cxp + 6, cyp + 4)
    ctx.stroke()
  }

  return ctx.getImageData(0, 0, size, size)
}

function markerIconName(className: string): string {
  switch (className) {
    case 'pothole':
      return 'marker-pothole'
    case 'alligator_crack':
      return 'marker-alligator'
    case 'longitudinal_crack':
      return 'marker-longitudinal'
    case 'transverse_crack':
      return 'marker-transverse'
    default:
      return 'marker-longitudinal'
  }
}

function markerWeight(className: string): number {
  switch (className) {
    case 'pothole':
      return 1.0
    case 'alligator_crack':
      return 0.8
    case 'transverse_crack':
      return 0.55
    default:
      return 0.45
  }
}

export default function MapView({
  summary,
  route,
  detections,
  selectedDetectionId,
  onSelectDetectionId,
  onOpenInExplorer,
  onOpenInPotholeIntelligence,
  onFlagWorkOrder,
  flaggedIds,
  selectedAreaId = 'ALL',
  selectedSurveyId = 'ALL',
  onChangeAreaId,
  onChangeSurveyId,
  inspectionScope,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapCanvasRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const [mapReady, setMapReady] = useState(false)
  const [tileNotice, setTileNotice] = useState<string | null>(null)
  const [gisScope, setGisScope] = useState<GisScopeResponse | null>(null)

  const effectiveAreaId = selectedAreaId || 'ALL'
  const effectiveSurveyId = inspectionScope?.inspectionId ?? (selectedSurveyId || 'ALL')

  useEffect(() => {
    let cancelled = false
    getFieldGisScope({
      corridor_id: effectiveAreaId,
      inspection_id: effectiveSurveyId,
    })
      .then((res) => {
        if (!cancelled) setGisScope(res)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [effectiveAreaId, effectiveSurveyId])

  const activeDetectionsList = gisScope ? gisScope.detections : detections
  const activeSegmentsList = useMemo(() => {
    if (gisScope && !gisScope.include_baseline_segments) return []
    return summary?.segments ?? []
  }, [gisScope, summary?.segments])

  const [basemap, setBasemap] = useState<MapBasemapId>('streets')
  const [is3D, setIs3D] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)

  const [showSegments, setShowSegments] = useState(true)
  const [showRoute, setShowRoute] = useState(true)
  const [showMarkers, setShowMarkers] = useState(true)
  const [showHeatmap, setShowHeatmap] = useState(false)
  const [minConf, setMinConf] = useState(14)
  const [enabledClasses, setEnabledClasses] = useState<Record<string, boolean>>({
    pothole: true,
    alligator_crack: true,
    longitudinal_crack: true,
    transverse_crack: true,
  })
  const [showConfPopover, setShowConfPopover] = useState(false)
  const [showLayersPanel, setShowLayersPanel] = useState(false)

  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<SearchHit[]>([])
  const [searchingOsm, setSearchingOsm] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchPin, setSearchPin] = useState<[number, number] | null>(null)

  const [playing, setPlaying] = useState(false)
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 2 | 4>(1)
  const [playbackProgress, setPlaybackProgress] = useState(0)

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('detection')
  const [framePreviewMode, setFramePreviewMode] = useState<FramePreviewMode>('annotated')
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null)
  const [segmentDetail, setSegmentDetail] = useState<SegmentDetailResponse | null>(null)
  const [segmentLoading, setSegmentLoading] = useState(false)

  const onSelectDetectionRef = useRef(onSelectDetectionId)
  onSelectDetectionRef.current = onSelectDetectionId

  const filteredDetections = useMemo(() => {
    const threshold = minConf / 100
    return activeDetectionsList.filter((d) => {
      if (!enabledClasses[d.class_name]) return false
      if (d.conf != null && d.conf < threshold) return false
      return true
    })
  }, [activeDetectionsList, enabledClasses, minConf])

  const geotaggedDetections = useMemo(
    () => filteredDetections.filter((d) => d.lat != null && d.lon != null),
    [filteredDetections]
  )

  const activeDetection = useMemo(() => {
    if (!filteredDetections.length) return null
    if (selectedDetectionId) {
      const found = filteredDetections.find((d) => d.detection_id === selectedDetectionId)
      if (found) return found
    }
    return filteredDetections[0]
  }, [filteredDetections, selectedDetectionId])

  const activeIndex = activeDetection
    ? filteredDetections.findIndex((d) => d.detection_id === activeDetection.detection_id)
    : -1

  const activeSegment = useMemo(() => {
    const targetSegId = selectedSegmentId ?? activeDetection?.segment_id
    if (!targetSegId) return null
    return summary?.segments.find((s) => s.segment_id === targetSegId) ?? null
  }, [selectedSegmentId, activeDetection, summary])

  const classCounts = useMemo(() => {
    const map: Record<string, number> = {}
    for (const d of activeDetectionsList) {
      map[d.class_name] = (map[d.class_name] || 0) + 1
    }
    return map
  }, [activeDetectionsList])

  const playbackTrack = useMemo(() => {
    if (gisScope?.playback_track?.length) {
      return gisScope.playback_track
    }
    if (route?.geojson.geometry.coordinates?.length) {
      return route.geojson.geometry.coordinates.map((coord, idx) => ({
        lon: coord[0],
        lat: coord[1],
        ts: route.timestamps[idx] ?? null,
      }))
    }
    return geotaggedDetections.map((d) => ({
      lon: d.lon as number,
      lat: d.lat as number,
      ts: d.utc_time || null,
    }))
  }, [gisScope, route, geotaggedDetections])

  const currentPlaybackPoint = useMemo(() => {
    if (!playbackTrack.length) return null
    const idx = Math.min(
      Math.floor((playbackProgress / 100) * (playbackTrack.length - 1)),
      playbackTrack.length - 1
    )
    return { ...playbackTrack[idx], idx }
  }, [playbackTrack, playbackProgress])

  useEffect(() => {
    const segId = selectedSegmentId
    if (!segId) {
      setSegmentDetail(null)
      return
    }
    let cancelled = false
    setSegmentLoading(true)
    getFieldSegmentDetail(segId)
      .then((res) => {
        if (!cancelled) {
          setSegmentDetail(res)
          setSegmentLoading(false)
        }
      })
      .catch(() => {
        if (!cancelled) setSegmentLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedSegmentId])

  useEffect(() => {
    const el = mapCanvasRef.current
    if (!el || mapRef.current) return

    maplibregl.setWorkerUrl(maplibreWorkerUrl)

    const styleSpec: maplibregl.StyleSpecification = {
      version: 8,
      name: 'UrbanRoadAI Enterprise GIS',
      sources: {
        'osm-streets': {
          type: 'raster',
          tiles: MAP_TILE_CONFIGS.streets.streetTiles!,
          tileSize: 256,
          maxzoom: MAP_TILE_CONFIGS.streets.maxZoom,
          attribution: MAP_TILE_CONFIGS.streets.attribution,
        },
        'satellite-base': {
          type: 'raster',
          tiles: MAP_TILE_CONFIGS.satellite.satelliteTiles!,
          tileSize: 256,
          maxzoom: MAP_TILE_CONFIGS.satellite.maxZoom,
          attribution: MAP_TILE_CONFIGS.satellite.attribution,
        },
        'hybrid-labels': {
          type: 'raster',
          tiles: MAP_TILE_CONFIGS.hybrid.labelsTiles!,
          tileSize: 256,
          maxzoom: MAP_TILE_CONFIGS.hybrid.maxZoom,
          attribution: '© CARTO, © OpenStreetMap',
        },
      },
      layers: [
        {
          id: 'bg-fallback',
          type: 'background',
          paint: { 'background-color': '#EEF2F7' },
        },
        {
          id: 'layer-streets',
          type: 'raster',
          source: 'osm-streets',
          layout: { visibility: 'visible' },
        },
        {
          id: 'layer-satellite',
          type: 'raster',
          source: 'satellite-base',
          layout: { visibility: 'none' },
        },
        {
          id: 'layer-hybrid-labels',
          type: 'raster',
          source: 'hybrid-labels',
          layout: { visibility: 'none' },
        },
      ],
    }

    const map = new maplibregl.Map({
      container: el,
      style: styleSpec,
      center: [77.498, 12.942],
      zoom: 13.3,
      pitch: 0,
      bearing: 0,
      attributionControl: false,
    })

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right')
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: 'metric' }), 'bottom-left')
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left')

    map.on('error', (evt: maplibregl.ErrorEvent) => {
      const msg = String(evt?.error?.message || '')
      if (msg && /tile|failed to fetch|network/i.test(msg)) {
        setTileNotice(
          'External tile network unreachable — GIS corridor, road segments, and defect markers remain active.'
        )
      }
    })

    map.on('load', () => {
      map.addImage('marker-pothole', createMarkerIcon('pothole', '#DC2626'))
      map.addImage('marker-alligator', createMarkerIcon('alligator_crack', '#0891B2'))
      map.addImage('marker-longitudinal', createMarkerIcon('longitudinal_crack', '#2563EB'))
      map.addImage('marker-transverse', createMarkerIcon('transverse_crack', '#D97706'))

      map.addSource('segments-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      })
      map.addSource('route-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      })
      map.addSource('detections-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      })
      map.addSource('selection-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      })
      map.addSource('playback-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      })
      map.addSource('search-pin-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      })

      map.addLayer({
        id: 'segments-selected-halo',
        type: 'line',
        source: 'segments-src',
        filter: ['==', ['get', 'segment_id'], ''],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#172B4D',
          'line-width': 13,
          'line-opacity': 0.35,
        },
      })

      map.addLayer({
        id: 'segments-casing',
        type: 'line',
        source: 'segments-src',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#FFFFFF',
          'line-width': 9,
          'line-opacity': 0.85,
        },
      })

      map.addLayer({
        id: 'segments-line',
        type: 'line',
        source: 'segments-src',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': [
            'match',
            ['get', 'band'],
            'good', '#16A34A',
            'fair', '#2563EB',
            'poor', '#F97316',
            'very_poor', '#DC2626',
            '#64748B',
          ],
          'line-width': 5.5,
          'line-opacity': 0.9,
        },
      })

      map.addLayer({
        id: 'route-line',
        type: 'line',
        source: 'route-src',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#0891B2',
          'line-width': 2.5,
          'line-dasharray': [2.5, 1.8],
          'line-opacity': 0.92,
        },
      })

      map.addLayer({
        id: 'detections-heatmap',
        type: 'heatmap',
        source: 'detections-src',
        layout: { visibility: 'none' },
        paint: {
          'heatmap-weight': ['coalesce', ['get', 'weight'], 0.6],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 10, 0.7, 16, 2.2],
          'heatmap-color': [
            'interpolate',
            ['linear'],
            ['heatmap-density'],
            0, 'rgba(37, 99, 235, 0)',
            0.25, 'rgba(8, 145, 178, 0.45)',
            0.5, 'rgba(249, 115, 22, 0.68)',
            0.8, 'rgba(220, 38, 38, 0.85)',
            1.0, 'rgba(127, 29, 29, 0.95)',
          ],
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 11, 14, 16, 30],
          'heatmap-opacity': 0.82,
        },
      })

      map.addLayer({
        id: 'detections-symbols',
        type: 'symbol',
        source: 'detections-src',
        layout: {
          'icon-image': ['get', 'icon'],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.55, 14, 0.72, 17, 0.95],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      })

      map.addLayer({
        id: 'selection-halo',
        type: 'circle',
        source: 'selection-src',
        paint: {
          'circle-radius': 18,
          'circle-color': ['coalesce', ['get', 'color'], '#2563EB'],
          'circle-opacity': 0.22,
          'circle-stroke-color': ['coalesce', ['get', 'color'], '#2563EB'],
          'circle-stroke-width': 2.5,
        },
      })

      map.addLayer({
        id: 'playback-halo',
        type: 'circle',
        source: 'playback-src',
        paint: {
          'circle-radius': 14,
          'circle-color': '#0891B2',
          'circle-opacity': 0.22,
        },
      })
      map.addLayer({
        id: 'playback-dot',
        type: 'circle',
        source: 'playback-src',
        paint: {
          'circle-radius': 6.5,
          'circle-color': '#0891B2',
          'circle-stroke-color': '#FFFFFF',
          'circle-stroke-width': 2.5,
        },
      })

      map.addLayer({
        id: 'search-pin-dot',
        type: 'circle',
        source: 'search-pin-src',
        paint: {
          'circle-radius': 8,
          'circle-color': '#2563EB',
          'circle-stroke-color': '#FFFFFF',
          'circle-stroke-width': 2.5,
        },
      })

      map.on('mouseenter', 'detections-symbols', () => {
        map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', 'detections-symbols', () => {
        map.getCanvas().style.cursor = ''
      })
      map.on('mouseenter', 'segments-line', () => {
        map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', 'segments-line', () => {
        map.getCanvas().style.cursor = ''
      })

      map.on('click', 'detections-symbols', (e: maplibregl.MapLayerMouseEvent) => {
        const feat = e.features?.[0]
        const did = feat?.properties?.detection_id as string | undefined
        if (did) {
          onSelectDetectionRef.current(did)
          setInspectorTab('detection')
        }
      })

      map.on('click', 'segments-line', (e: maplibregl.MapLayerMouseEvent) => {
        const markerHits = map.queryRenderedFeatures(e.point, { layers: ['detections-symbols'] })
        if (markerHits.length > 0) return
        const feat = e.features?.[0]
        const sid = feat?.properties?.segment_id as string | undefined
        if (sid) {
          setSelectedSegmentId(sid)
          setInspectorTab('segment')
        }
      })

      setMapReady(true)
    })

    mapRef.current = map
    return () => {
      map.remove()
      mapRef.current = null
      setMapReady(false)
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    setTileNotice(null)
    map.setLayoutProperty('layer-streets', 'visibility', basemap === 'streets' ? 'visible' : 'none')
    map.setLayoutProperty(
      'layer-satellite',
      'visibility',
      basemap === 'satellite' || basemap === 'hybrid' ? 'visible' : 'none'
    )
    map.setLayoutProperty(
      'layer-hybrid-labels',
      'visibility',
      basemap === 'hybrid' ? 'visible' : 'none'
    )
  }, [basemap, mapReady])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    map.easeTo({
      pitch: is3D ? 52 : 0,
      bearing: is3D ? -18 : 0,
      duration: 500,
    })
  }, [is3D, mapReady])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return

    const segSrc = map.getSource('segments-src') as maplibregl.GeoJSONSource | undefined
    if (segSrc) {
      segSrc.setData({
        type: 'FeatureCollection',
        features: activeSegmentsList
          .filter((s) => s.coordinates.length >= 2)
          .map((s) => ({
            type: 'Feature',
            properties: {
              segment_id: s.segment_id,
              band: s.band ?? 'unknown',
              score: s.score ?? 0,
              n_defects: s.n_defects,
            },
            geometry: {
              type: 'LineString',
              coordinates: s.coordinates,
            },
          })),
      })
    }

    const routeSrc = map.getSource('route-src') as maplibregl.GeoJSONSource | undefined
    if (routeSrc) {
      const routeFeatures = gisScope?.routes?.length
        ? gisScope.routes.map((rt) => rt.geojson as GeoJSON.Feature)
        : route?.geojson
        ? [route.geojson as GeoJSON.Feature]
        : []
      routeSrc.setData({
        type: 'FeatureCollection',
        features: routeFeatures,
      })
    }

    const detSrc = map.getSource('detections-src') as maplibregl.GeoJSONSource | undefined
    if (detSrc) {
      detSrc.setData({
        type: 'FeatureCollection',
        features: geotaggedDetections.map((d) => ({
          type: 'Feature',
          properties: {
            detection_id: d.detection_id,
            class_name: d.class_name,
            conf: d.conf ?? 0,
            icon: markerIconName(d.class_name),
            weight: markerWeight(d.class_name),
          },
          geometry: {
            type: 'Point',
            coordinates: [d.lon as number, d.lat as number],
          },
        })),
      })
    }
  }, [activeSegmentsList, gisScope, route, geotaggedDetections, mapReady])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return

    if (gisScope?.bounds) {
      map.fitBounds(
        [
          [gisScope.bounds.min_lon, gisScope.bounds.min_lat],
          [gisScope.bounds.max_lon, gisScope.bounds.max_lat],
        ],
        { padding: 60, maxZoom: 16.5, duration: 600 }
      )
      return
    }

    if (inspectionScope && geotaggedDetections.length > 0) {
      const bounds = new maplibregl.LngLatBounds()
      geotaggedDetections.forEach((d) => bounds.extend([d.lon as number, d.lat as number]))
      map.fitBounds(bounds, { padding: 70, maxZoom: 16.5, duration: 600 })
      return
    }

    if (route?.bounds) {
      map.fitBounds(
        [
          [route.bounds.min_lon, route.bounds.min_lat],
          [route.bounds.max_lon, route.bounds.max_lat],
        ],
        { padding: 55, maxZoom: 16, duration: 600 }
      )
    }
  }, [gisScope, route, inspectionScope, geotaggedDetections.length, mapReady])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return

    const selSrc = map.getSource('selection-src') as maplibregl.GeoJSONSource | undefined
    if (selSrc) {
      if (activeDetection && activeDetection.lat != null && activeDetection.lon != null) {
        selSrc.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { color: classColor(activeDetection.class_name).hex },
              geometry: {
                type: 'Point',
                coordinates: [activeDetection.lon, activeDetection.lat],
              },
            },
          ],
        })
      } else {
        selSrc.setData({ type: 'FeatureCollection', features: [] })
      }
    }

    if (map.getLayer('segments-selected-halo')) {
      map.setFilter('segments-selected-halo', [
        '==',
        ['get', 'segment_id'],
        selectedSegmentId ?? activeDetection?.segment_id ?? '',
      ])
    }
  }, [activeDetection, selectedSegmentId, mapReady])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    const segVis = showSegments ? 'visible' : 'none'
    map.setLayoutProperty('segments-line', 'visibility', segVis)
    map.setLayoutProperty('segments-casing', 'visibility', segVis)
    map.setLayoutProperty('segments-selected-halo', 'visibility', segVis)
    map.setLayoutProperty('route-line', 'visibility', showRoute ? 'visible' : 'none')
    map.setLayoutProperty('detections-symbols', 'visibility', showMarkers ? 'visible' : 'none')
    map.setLayoutProperty('selection-halo', 'visibility', showMarkers ? 'visible' : 'none')
    map.setLayoutProperty('detections-heatmap', 'visibility', showHeatmap ? 'visible' : 'none')
  }, [showSegments, showRoute, showMarkers, showHeatmap, mapReady])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    const pbSrc = map.getSource('playback-src') as maplibregl.GeoJSONSource | undefined
    if (!pbSrc) return
    if (currentPlaybackPoint && (playing || playbackProgress > 0)) {
      pbSrc.setData({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'Point',
              coordinates: [currentPlaybackPoint.lon, currentPlaybackPoint.lat],
            },
          },
        ],
      })
    } else {
      pbSrc.setData({ type: 'FeatureCollection', features: [] })
    }
  }, [currentPlaybackPoint, playing, playbackProgress, mapReady])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    const pinSrc = map.getSource('search-pin-src') as maplibregl.GeoJSONSource | undefined
    if (!pinSrc) return
    pinSrc.setData({
      type: 'FeatureCollection',
      features: searchPin
        ? [
            {
              type: 'Feature',
              properties: {},
              geometry: { type: 'Point', coordinates: searchPin },
            },
          ]
        : [],
    })
  }, [searchPin, mapReady])

  useEffect(() => {
    if (!playing || !playbackTrack.length) return
    const timer = window.setInterval(() => {
      setPlaybackProgress((p) => {
        const next = p + 0.35 * playbackSpeed
        if (next >= 100) {
          setPlaying(false)
          return 100
        }
        return next
      })
    }, 60)
    return () => window.clearInterval(timer)
  }, [playing, playbackSpeed, playbackTrack.length])

  const localHits = useMemo<SearchHit[]>(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return []
    const hits: SearchHit[] = []

    const coordMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/)
    if (coordMatch) {
      const lat = parseFloat(coordMatch[1])
      const lon = parseFloat(coordMatch[2])
      if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
        hits.push({
          id: `coord-${lat}-${lon}`,
          label: `Jump to ${lat.toFixed(5)}, ${lon.toFixed(5)}`,
          sublabel: 'WGS84 Coordinate',
          kind: 'osm_place',
          lat,
          lon,
        })
      }
    }

    for (const seg of summary?.segments ?? []) {
      if (
        seg.coordinates.length > 0 &&
        (seg.segment_id.toLowerCase().includes(q) ||
          (seg.road_name || '').toLowerCase().includes(q))
      ) {
        const mid = seg.coordinates[Math.floor(seg.coordinates.length / 2)]
        hits.push({
          id: seg.segment_id,
          label: `${seg.segment_id}${seg.road_name ? ` — ${seg.road_name}` : ''}`,
          sublabel: `${seg.length_m.toFixed(0)} m • ${bandStyle(seg.band).label} (${seg.n_defects} defects)`,
          kind: 'segment',
          lon: mid[0],
          lat: mid[1],
        })
        if (hits.length >= 5) break
      }
    }

    for (const d of geotaggedDetections) {
      if (
        d.detection_id.toLowerCase().includes(q) ||
        d.class_name.toLowerCase().includes(q) ||
        (d.segment_id || '').toLowerCase().includes(q)
      ) {
        hits.push({
          id: d.detection_id,
          label: `${d.detection_id} — ${formatClassShort(d.class_name)}`,
          sublabel: `${d.segment_id ?? 'Unmatched'} • ${d.conf != null ? `${Math.round(d.conf * 100)}% conf` : ''}`,
          kind: 'detection',
          lat: d.lat as number,
          lon: d.lon as number,
        })
        if (hits.length >= 10) break
      }
    }

    return hits
  }, [searchQuery, summary, geotaggedDetections])

  const handleOsmSearch = async () => {
    const q = searchQuery.trim()
    if (!q) return
    setSearchOpen(true)
    if (localHits.length > 0) {
      setSearchResults(localHits)
    }
    setSearchingOsm(true)
    try {
      const resp = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`,
        { headers: { Accept: 'application/json' } }
      )
      if (!resp.ok) throw new Error('OSM search unavailable')
      const json = (await resp.json()) as Array<{
        place_id: number
        display_name: string
        lat: string
        lon: string
      }>
      const osmHits: SearchHit[] = json.map((item) => ({
        id: `osm-${item.place_id}`,
        label: item.display_name.split(',')[0],
        sublabel: item.display_name,
        kind: 'osm_place',
        lat: parseFloat(item.lat),
        lon: parseFloat(item.lon),
      }))
      setSearchResults([...localHits, ...osmHits])
    } catch {
      setSearchResults(localHits)
    } finally {
      setSearchingOsm(false)
    }
  }

  const handlePickSearchHit = (hit: SearchHit) => {
    setSearchOpen(false)
    const map = mapRef.current
    if (map) {
      map.flyTo({ center: [hit.lon, hit.lat], zoom: 17, duration: 750 })
    }
    if (hit.kind === 'detection') {
      setSearchPin(null)
      onSelectDetectionId(hit.id)
      setInspectorTab('detection')
    } else if (hit.kind === 'segment') {
      setSearchPin(null)
      setSelectedSegmentId(hit.id)
      setInspectorTab('segment')
    } else {
      setSearchPin([hit.lon, hit.lat])
    }
  }

  const fitCorridor = () => {
    const map = mapRef.current
    if (!map) return
    if (inspectionScope && geotaggedDetections.length > 0) {
      const bounds = new maplibregl.LngLatBounds()
      geotaggedDetections.forEach((d) => bounds.extend([d.lon as number, d.lat as number]))
      map.fitBounds(bounds, { padding: 70, maxZoom: 16.5, duration: 600 })
      return
    }
    if (route?.bounds) {
      map.fitBounds(
        [
          [route.bounds.min_lon, route.bounds.min_lat],
          [route.bounds.max_lon, route.bounds.max_lat],
        ],
        { padding: 55, maxZoom: 16, duration: 600 }
      )
    }
  }

  const handleToggleFullscreen = () => {
    if (!containerRef.current) return
    if (!document.fullscreenElement) {
      containerRef.current
        .requestFullscreen()
        .then(() => setIsFullscreen(true))
        .catch(() => {})
    } else {
      document
        .exitFullscreen()
        .then(() => setIsFullscreen(false))
        .catch(() => {})
    }
  }

  const handleExportGeoJSON = () => {
    const fc = {
      type: 'FeatureCollection',
      features: [
        ...(route ? [route.geojson] : []),
        ...(summary?.segments ?? [])
          .filter((s) => s.coordinates.length >= 2)
          .map((s) => ({
            type: 'Feature',
            properties: {
              segment_id: s.segment_id,
              band: s.band,
              score: s.score,
              n_defects: s.n_defects,
              osm_way_id: s.osm_way_id ?? null,
              road_name: s.road_name ?? null,
            },
            geometry: { type: 'LineString', coordinates: s.coordinates },
          })),
        ...geotaggedDetections.map((d) => ({
          type: 'Feature',
          properties: {
            detection_id: d.detection_id,
            class_name: d.class_name,
            conf: d.conf,
            segment_id: d.segment_id,
            clip_file: d.clip_file,
            utc_time: d.utc_time,
          },
          geometry: { type: 'Point', coordinates: [d.lon, d.lat] },
        })),
      ],
    }
    downloadBlob('urbanroadai_geospatial_export.geojson', JSON.stringify(fc, null, 2), 'application/geo+json')
  }

  const activeBbox = useMemo(() => {
    if (
      !activeDetection ||
      activeDetection.x1 == null ||
      activeDetection.y1 == null ||
      activeDetection.x2 == null ||
      activeDetection.y2 == null
    ) {
      return null
    }
    const imgW = activeDetection.image_width ?? 1280
    const imgH = activeDetection.image_height ?? 720
    return {
      leftPct: (activeDetection.x1 / imgW) * 100,
      topPct: (activeDetection.y1 / imgH) * 100,
      widthPct: ((activeDetection.x2 - activeDetection.x1) / imgW) * 100,
      heightPct: ((activeDetection.y2 - activeDetection.y1) / imgH) * 100,
    }
  }, [activeDetection])

  const dropdownHits = searchResults.length > 0 ? searchResults : localHits

  return (
    <div
      ref={containerRef}
      className="flex-1 flex flex-col lg:flex-row min-h-[calc(100dvh-4rem)] lg:h-[calc(100dvh-4rem)] overflow-hidden bg-[#F5F7FA]"
    >
      {/* Left: Interactive MapLibre GL JS Map Canvas */}
      <div className="relative flex-1 h-[620px] lg:h-full min-h-[520px] overflow-hidden bg-[#EEF2F7]">
        <div ref={mapCanvasRef} className="absolute inset-0 w-full h-full" />

        {/* Top Floating HUD + Search */}
        <div className="absolute top-3 left-3 right-3 z-10 flex flex-col gap-2 pointer-events-none">
          {/* Row 1: Area & Survey Scope Selectors + Basemap + 3D + Fullscreen */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 bg-white/95 backdrop-blur-md px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] shadow-sm">
              <div className="w-2 h-2 rounded-full bg-[#16A34A] shrink-0" aria-hidden="true" />
              <select
                aria-label="Filter map by area"
                value={effectiveAreaId}
                onChange={(e) => {
                  const nextArea = e.target.value
                  onChangeAreaId?.(nextArea)
                  onChangeSurveyId?.('ALL')
                  inspectionScope?.onClear()
                }}
                className="h-7 px-2 rounded border border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold text-[#172B4D] max-w-[175px]"
              >
                <option value="ALL">All Areas ({gisScope?.areas.length ?? 3})</option>
                {(gisScope?.areas ?? []).map((a) => (
                  <option key={a.corridor_id} value={a.corridor_id}>
                    {a.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter map by survey"
                value={effectiveSurveyId}
                onChange={(e) => {
                  const nextSrv = e.target.value
                  if (inspectionScope && nextSrv !== inspectionScope.inspectionId) {
                    inspectionScope.onClear()
                  }
                  onChangeSurveyId?.(nextSrv)
                }}
                className="h-7 px-2 rounded border border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-medium text-[#172B4D] max-w-[195px]"
              >
                <option value="ALL">All Surveys ({gisScope?.surveys.length ?? 1})</option>
                {(gisScope?.surveys ?? []).map((s) => (
                  <option key={s.inspection_id} value={s.inspection_id}>
                    {s.name} ({s.total_detections} dets)
                  </option>
                ))}
              </select>

              <span className="font-mono text-[10px] text-[#64748B] px-1">
                <strong className="text-[#0891B2]">{geotaggedDetections.length}</strong> pts
              </span>

              <button
                type="button"
                onClick={fitCorridor}
                className="flex items-center gap-1 px-2.5 py-1 bg-[#2563EB] text-white text-[11px] font-semibold rounded-md hover:bg-[#1D4ED8] transition-colors"
              >
                <Navigation className="w-3 h-3" aria-hidden="true" />
                <span>Fit Route</span>
              </button>
            </div>

            {/* Right Controls: Conf + Basemap + 3D + Fullscreen */}
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 relative">
              <button
                type="button"
                onClick={() => setShowConfPopover((v) => !v)}
                className="flex items-center gap-1.5 bg-white/95 backdrop-blur-md px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] shadow-sm text-[11px]"
              >
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                  Conf
                </span>
                <span className="font-mono text-[#0891B2] font-semibold">≥ {minConf}%</span>
                <SlidersHorizontal className="w-3 h-3 text-[#64748B]" aria-hidden="true" />
              </button>

              {showConfPopover && (
                <div className="absolute top-10 left-0 bg-white border border-[#CBD5E1] rounded-lg shadow-lg p-3 w-56 z-30">
                  <label className="flex items-center justify-between text-xs font-semibold text-[#172B4D] mb-2">
                    <span>Min Confidence</span>
                    <span className="font-mono text-[#2563EB]">{minConf}%</span>
                  </label>
                  <input
                    type="range"
                    min={14}
                    max={85}
                    value={minConf}
                    onChange={(e) => setMinConf(Number(e.target.value))}
                    className="w-full accent-[#2563EB]"
                  />
                  <div className="flex justify-between font-mono text-[10px] text-[#64748B] mt-1">
                    <span>14% (YOLO cfg)</span>
                    <span>85%</span>
                  </div>
                </div>
              )}

              <div className="flex items-center bg-white/95 backdrop-blur-md p-0.5 rounded-lg border border-[#E2E8F0] shadow-sm text-[11px]">
                {(Object.keys(MAP_TILE_CONFIGS) as MapBasemapId[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setBasemap(mode)}
                    title={MAP_TILE_CONFIGS[mode].description}
                    className={cx(
                      'px-2 py-1 rounded text-[11px] transition-colors whitespace-nowrap',
                      basemap === mode
                        ? 'bg-[#2563EB] text-white font-semibold'
                        : 'text-[#64748B] hover:text-[#172B4D]'
                    )}
                  >
                    {MAP_TILE_CONFIGS[mode].label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setIs3D((v) => !v)}
                className={cx(
                  'flex items-center gap-1 px-2.5 py-1.5 rounded-lg border shadow-sm text-[11px] font-semibold transition-colors',
                  is3D
                    ? 'bg-[#172B4D] text-white border-[#172B4D]'
                    : 'bg-white/95 text-[#434655] border-[#E2E8F0] hover:text-[#2563EB]'
                )}
                title="Toggle 3D perspective tilt"
              >
                <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{is3D ? '3D' : '2D'}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleFullscreen}
                className="p-1.5 bg-white/95 backdrop-blur-md rounded-lg border border-[#E2E8F0] shadow-sm text-[#434655] hover:text-[#2563EB]"
                title="Toggle Fullscreen"
                aria-label="Toggle Fullscreen"
              >
                {isFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {/* Row 2: Compact Search & Locate */}
          <div className="pointer-events-auto relative w-full sm:w-80">
            <div className="flex items-center bg-white/95 backdrop-blur-md rounded-lg border border-[#E2E8F0] shadow-sm overflow-hidden">
              <Search className="w-3.5 h-3.5 text-[#64748B] ml-2.5 shrink-0" aria-hidden="true" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setSearchResults([])
                  setSearchOpen(true)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleOsmSearch()
                }}
                placeholder="Search detection, segment (RT_012), road, lat,lon..."
                className="flex-1 h-8 px-2 text-xs text-[#172B4D] bg-transparent focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('')
                    setSearchResults([])
                    setSearchPin(null)
                  }}
                  className="p-1 text-[#64748B] hover:text-[#172B4D]"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={handleOsmSearch}
                disabled={!searchQuery.trim() || searchingOsm}
                className="h-8 px-2.5 bg-[#F8FAFC] border-l border-[#E2E8F0] text-[11px] font-semibold text-[#2563EB] hover:bg-blue-50 disabled:opacity-50"
              >
                {searchingOsm ? '...' : 'Locate'}
              </button>
            </div>

            {searchOpen && dropdownHits.length > 0 && (
              <div className="absolute top-9 left-0 right-0 bg-white border border-[#CBD5E1] rounded-lg shadow-lg max-h-60 overflow-y-auto z-30 divide-y divide-[#F1F5F9]">
                {dropdownHits.map((hit) => (
                  <button
                    key={hit.id}
                    type="button"
                    onClick={() => handlePickSearchHit(hit)}
                    className="w-full px-3 py-2 text-left hover:bg-[#F8FAFC] flex items-start gap-2"
                  >
                    <LocateFixed className="w-3.5 h-3.5 text-[#2563EB] shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#172B4D] truncate">{hit.label}</div>
                      <div className="text-[10px] text-[#64748B] truncate font-mono">{hit.sublabel}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Notices */}
        <div className="absolute top-28 left-3 right-3 z-10 flex flex-col gap-1.5 pointer-events-none">
          {inspectionScope && geotaggedDetections.length === 0 && (
            <div className="self-start bg-[#FFFBEB]/95 border border-[#FDE68A] text-[#92400E] px-3 py-1.5 rounded-md shadow-sm text-xs flex items-center gap-2 pointer-events-auto">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                Uploaded inspection <strong>{inspectionScope.name}</strong> has no geotagged frames;
                corridor road segments remain visible while defects cannot be plotted without GPS.
              </span>
            </div>
          )}
          {tileNotice && (
            <div className="self-start bg-white/95 border border-[#CBD5E1] text-[#434655] px-3 py-1 rounded-md shadow-sm text-[11px]">
              {tileNotice}
            </div>
          )}
        </div>

        {/* Floating Layer Controls */}
        <div className="hidden md:block absolute bottom-20 left-3 z-10">
          {!showLayersPanel ? (
            <button
              type="button"
              onClick={() => setShowLayersPanel(true)}
              className="flex items-center gap-2 bg-white/95 backdrop-blur-md px-3 py-2 rounded-lg border border-[#E2E8F0] shadow-sm text-xs font-semibold text-[#172B4D]"
            >
              <Layers className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
              <span>Layers &amp; Legend</span>
            </button>
          ) : (
            <div className="w-68 bg-white/95 backdrop-blur-md border border-[#E2E8F0] rounded-lg shadow-sm p-3.5 text-xs">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#172B4D] flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
                  GIS Layers
                </span>
                <button
                  type="button"
                  onClick={() => setShowLayersPanel(false)}
                  className="text-[10px] font-mono text-[#64748B] hover:text-[#172B4D]"
                >
                  Hide
                </button>
              </div>

              <div className="flex flex-col gap-1.5 pb-2.5 border-b border-[#E2E8F0]">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={showSegments}
                      onChange={(e) => setShowSegments(e.target.checked)}
                      className="accent-[#16A34A]"
                    />
                    <span className="text-[#172B4D]">Road Condition Segments</span>
                  </span>
                  <span className="font-mono text-[10px] text-[#64748B]">
                    {summary?.counts.segments ?? 84}
                  </span>
                </label>

                <label className="flex items-center justify-between cursor-pointer">
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={showRoute}
                      onChange={(e) => setShowRoute(e.target.checked)}
                      className="accent-[#0891B2]"
                    />
                    <span className="text-[#172B4D]">GPX Survey Route</span>
                  </span>
                  <span className="font-mono text-[10px] text-[#64748B]">
                    {route?.distance_km ?? 8.33} km
                  </span>
                </label>

                <label className="flex items-center justify-between cursor-pointer">
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={showMarkers}
                      onChange={(e) => setShowMarkers(e.target.checked)}
                      className="accent-[#2563EB]"
                    />
                    <span className="text-[#172B4D]">Defect Markers</span>
                  </span>
                  <span className="font-mono text-[10px] text-[#64748B]">
                    {geotaggedDetections.length}
                  </span>
                </label>

                <label className="flex items-center justify-between cursor-pointer">
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={showHeatmap}
                      onChange={(e) => setShowHeatmap(e.target.checked)}
                      className="accent-[#DC2626]"
                    />
                    <span className="flex items-center gap-1 text-[#172B4D]">
                      <Flame className="w-3 h-3 text-[#F97316]" aria-hidden="true" />
                      Defect-Density Heatmap
                    </span>
                  </span>
                </label>
              </div>

              <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] block mt-2.5 mb-1.5">
                Defect Markers (Shape + Color)
              </span>
              <div className="flex flex-col gap-1 pb-2.5 border-b border-[#E2E8F0]">
                {[
                  { key: 'pothole', label: 'Potholes (Bullseye)', color: '#DC2626' },
                  { key: 'alligator_crack', label: 'Alligator Cracks (Diamond)', color: '#0891B2' },
                  { key: 'longitudinal_crack', label: 'Longitudinal (Capsule)', color: '#2563EB' },
                  { key: 'transverse_crack', label: 'Transverse (Triangle)', color: '#D97706' },
                ].map((c) => (
                  <label key={c.key} className="flex items-center justify-between cursor-pointer">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={enabledClasses[c.key]}
                        onChange={(e) =>
                          setEnabledClasses((prev) => ({ ...prev, [c.key]: e.target.checked }))
                        }
                        className="accent-[#2563EB]"
                      />
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: c.color }}
                      />
                      <span className="text-[#172B4D]">{c.label}</span>
                    </span>
                    <span className="font-mono text-[10px] text-[#64748B]">
                      {classCounts[c.key] ?? 0}
                    </span>
                  </label>
                ))}
              </div>

              <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] block mt-2.5 mb-1.5">
                Road Condition Scale
              </span>
              <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-1.5 rounded-full bg-[#16A34A]" /> Good
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-1.5 rounded-full bg-[#2563EB]" /> Fair
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-1.5 rounded-full bg-[#F97316]" /> Poor
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-1.5 rounded-full bg-[#DC2626]" /> Very Poor
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Bottom GPS Route Playback Strip */}
        <div className="hidden sm:flex absolute bottom-3 left-1/2 -translate-x-1/2 z-10 w-[410px] max-w-[60%] bg-white/95 backdrop-blur-md border border-[#E2E8F0] rounded-lg shadow-sm px-3 py-1.5 items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              if (playbackProgress >= 100) setPlaybackProgress(0)
              setPlaying((p) => !p)
            }}
            disabled={!playbackTrack.length}
            className="w-8 h-8 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] text-white flex items-center justify-center shrink-0 disabled:opacity-40"
            title={playing ? 'Pause Route Playback' : 'Play GPS Route Playback'}
            aria-label={playing ? 'Pause Route Playback' : 'Play GPS Route Playback'}
          >
            {playing ? (
              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5 ml-0.5" aria-hidden="true" />
            )}
          </button>

          <div className="flex-1 flex flex-col gap-1 min-w-0">
            <div className="flex items-center justify-between font-mono text-[10px] text-[#64748B]">
              <span className="font-semibold text-[#172B4D] flex items-center gap-1.5">
                <RouteIcon className="w-3 h-3 text-[#0891B2]" aria-hidden="true" />
                Route Playback ({currentPlaybackPoint?.idx ?? 0}/{playbackTrack.length} pts)
              </span>
              <span className="truncate ml-2">
                {currentPlaybackPoint?.ts ? formatUtcToIst(currentPlaybackPoint.ts) : 'Ready'}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={0.2}
              value={playbackProgress}
              onChange={(e) => {
                setPlaying(false)
                setPlaybackProgress(Number(e.target.value))
              }}
              className="w-full accent-[#0891B2]"
              aria-label="Route playback timeline"
            />
          </div>

          <button
            type="button"
            onClick={() => setPlaybackSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))}
            className="px-2 py-1 rounded border border-[#E2E8F0] bg-[#F8FAFC] font-mono text-[11px] font-semibold text-[#172B4D] shrink-0"
            title="Cycle playback speed"
          >
            {playbackSpeed}x
          </button>
        </div>
      </div>

      {/* Right Slide-Over Engineering Inspector Drawer */}
      <aside
        aria-label="GIS Defect and Segment Inspector"
        className="w-full lg:w-[410px] xl:w-[435px] bg-white border-t lg:border-t-0 lg:border-l border-[#E2E8F0] flex flex-col overflow-y-auto shrink-0"
      >
        <div className="px-4 py-2.5 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center bg-white p-0.5 rounded-md border border-[#E2E8F0] text-xs w-full">
            <button
              type="button"
              onClick={() => setInspectorTab('detection')}
              className={cx(
                'flex-1 py-1.5 px-2.5 rounded text-xs font-semibold transition-colors flex items-center justify-center gap-1.5',
                inspectorTab === 'detection'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#64748B] hover:text-[#172B4D]'
              )}
            >
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Defect Inspector</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (!selectedSegmentId && activeDetection?.segment_id) {
                  setSelectedSegmentId(activeDetection.segment_id)
                }
                setInspectorTab('segment')
              }}
              className={cx(
                'flex-1 py-1.5 px-2.5 rounded text-xs font-semibold transition-colors flex items-center justify-center gap-1.5',
                inspectorTab === 'segment'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#64748B] hover:text-[#172B4D]'
              )}
            >
              <RouteIcon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Segment Panel</span>
            </button>
          </div>
        </div>

        {inspectorTab === 'segment' ? (
          <div className="p-5 flex flex-col gap-4 flex-1">
            {segmentLoading ? (
              <p className="text-xs text-[#64748B]">Loading road segment telemetry...</p>
            ) : segmentDetail || activeSegment ? (
              (() => {
                const seg = segmentDetail
                const segBand = bandStyle(seg?.band ?? activeSegment?.band)
                const segId = seg?.segment_id ?? activeSegment?.segment_id ?? '—'
                return (
                  <>
                    <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#E2E8F0]">
                      <div>
                        <span className="font-mono text-[10px] uppercase text-[#2563EB] font-bold">
                          Clickable GIS Segment Inspector
                        </span>
                        <h2 className="font-mono text-lg font-bold text-[#172B4D] m-0 mt-0.5">
                          {segId}
                        </h2>
                        <p className="text-xs text-[#64748B] m-0 mt-0.5">
                          {seg?.road_name || activeSegment?.road_name || 'Corridor Sub-Segment'} •{' '}
                          {seg?.road_type ?? activeSegment?.road_type ?? 'gps_track_chunk'}
                        </p>
                      </div>
                      <span
                        className={cx(
                          'px-2.5 py-1 rounded border font-mono text-[11px] font-bold uppercase',
                          segBand.badgeClass
                        )}
                      >
                        {segBand.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 font-mono text-xs">
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-2.5">
                        <span className="text-[10px] text-[#64748B] block uppercase">Score</span>
                        <strong className="text-base text-[#172B4D]">
                          {(seg?.score ?? activeSegment?.score) != null
                            ? `${(seg?.score ?? activeSegment?.score)!.toFixed(1)}`
                            : '—'}
                        </strong>
                        <span className="text-[10px] text-[#64748B]"> / 100</span>
                      </div>
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-2.5">
                        <span className="text-[10px] text-[#64748B] block uppercase">Length</span>
                        <strong className="text-base text-[#172B4D]">
                          {(seg?.length_m ?? activeSegment?.length_m ?? 0).toFixed(0)} m
                        </strong>
                      </div>
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-2.5">
                        <span className="text-[10px] text-[#64748B] block uppercase">Defects</span>
                        <strong className="text-base text-[#DC2626]">
                          {seg?.n_defects ?? activeSegment?.n_defects ?? 0}
                        </strong>
                      </div>
                    </div>

                    <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3.5 text-xs flex flex-col gap-2">
                      <div className="flex justify-between">
                        <span className="text-[#64748B]">OSM Way ID</span>
                        <span className="font-mono font-semibold text-[#172B4D]">
                          {seg?.osm_way_id ?? activeSegment?.osm_way_id ?? 'GPS track segment'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#64748B]">Defect Density</span>
                        <span className="font-mono font-semibold text-[#172B4D]">
                          {(seg?.defect_density ?? activeSegment?.defect_density ?? 0).toFixed(1)} / 100 m
                        </span>
                      </div>
                    </div>

                    {seg?.maintenance && (
                      <div className="bg-blue-50/60 border border-blue-200 rounded-lg p-3.5 flex flex-col gap-1.5">
                        <span className="text-[10px] font-mono font-bold uppercase text-[#2563EB]">
                          Maintenance Triage • Priority: {seg.maintenance.priority}
                        </span>
                        <strong className="text-xs text-[#172B4D]">
                          {seg.maintenance.action_title}
                        </strong>
                        <p className="text-[11px] text-[#434655] m-0 leading-relaxed">
                          {seg.maintenance.rationale}
                        </p>
                      </div>
                    )}

                    {seg && seg.detections.length > 0 && (
                      <div className="flex flex-col gap-2">
                        <span className="text-xs font-semibold text-[#172B4D]">
                          Detections in {seg.segment_id} ({seg.detections.length})
                        </span>
                        <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto">
                          {seg.detections.map((d) => (
                            <button
                              key={d.detection_id}
                              type="button"
                              onClick={() => {
                                onSelectDetectionId(d.detection_id)
                                setInspectorTab('detection')
                              }}
                              className="flex items-center justify-between px-3 py-2 rounded border border-[#E2E8F0] hover:bg-[#F8FAFC] text-left text-xs"
                            >
                              <span className="font-mono font-bold text-[#172B4D]">
                                {d.detection_id}
                              </span>
                              <span
                                className="font-semibold"
                                style={{ color: classColor(d.class_name).hex }}
                              >
                                {formatClassShort(d.class_name)}
                              </span>
                              <span className="font-mono text-[#64748B]">
                                {d.conf != null ? `${Math.round(d.conf * 100)}%` : '—'}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )
              })()
            ) : (
              <div className="text-xs text-[#64748B] leading-relaxed">
                Click any colour-coded road segment on the map to inspect its GPS length, condition
                score, matching defects, and maintenance assessment.
              </div>
            )}
          </div>
        ) : activeDetection ? (
          <>
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-3 shrink-0">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span
                    className={cx(
                      'px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase border',
                      classColor(activeDetection.class_name).badgeBg,
                      classColor(activeDetection.class_name).text,
                      classColor(activeDetection.class_name).border
                    )}
                  >
                    {classCode(activeDetection.class_name)} • {classColor(activeDetection.class_name).priority}
                  </span>
                  <span className="font-mono text-xs text-[#64748B]">
                    {activeDetection.detection_id}
                  </span>
                </div>
                <h2 className="text-base font-bold text-[#172B4D] m-0">
                  {formatClassLabel(activeDetection.class_name)}
                </h2>
              </div>
              <div className="text-right font-mono">
                <span className="text-xs text-[#64748B] block">Confidence</span>
                <span className="text-base font-bold text-[#2563EB]">
                  {activeDetection.conf != null ? `${(activeDetection.conf * 100).toFixed(1)}%` : '—'}
                </span>
              </div>
            </div>

            <div className="p-5 flex flex-col gap-4 flex-1">
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#172B4D]">
                    Inspection Imagery
                  </span>
                  <div className="flex items-center bg-[#F1F5F9] p-0.5 rounded border border-[#E2E8F0] text-[10px]">
                    {(['annotated', 'original', 'split'] as FramePreviewMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setFramePreviewMode(m)}
                        className={cx(
                          'px-2 py-0.5 rounded capitalize',
                          framePreviewMode === m
                            ? 'bg-white text-[#2563EB] font-semibold shadow-sm'
                            : 'text-[#64748B]'
                        )}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                {framePreviewMode === 'split' ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded border border-[#E2E8F0] bg-slate-950 overflow-hidden aspect-video relative">
                      {activeDetection.image_url && (
                        <img
                          src={activeDetection.image_url}
                          alt={`Original ${activeDetection.detection_id}`}
                          className="w-full h-full object-cover"
                        />
                      )}
                      <span className="absolute bottom-1 left-1 px-1.5 py-0.5 bg-slate-950/75 text-white font-mono text-[9px] rounded">
                        Original
                      </span>
                    </div>
                    <div className="rounded border border-[#E2E8F0] bg-slate-950 overflow-hidden aspect-video relative">
                      {(activeDetection.annotated_url || activeDetection.image_url) && (
                        <img
                          src={activeDetection.annotated_url || activeDetection.image_url || ''}
                          alt={`Annotated ${activeDetection.detection_id}`}
                          className="w-full h-full object-cover"
                        />
                      )}
                      <span className="absolute bottom-1 left-1 px-1.5 py-0.5 bg-[#2563EB]/90 text-white font-mono text-[9px] rounded">
                        Annotated
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="relative rounded-lg overflow-hidden border border-[#E2E8F0] bg-slate-950 aspect-video">
                    {(framePreviewMode === 'annotated' && activeDetection.annotated_url) ? (
                      <img
                        src={activeDetection.annotated_url}
                        alt={`Annotated YOLO frame for ${activeDetection.detection_id}`}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      activeDetection.image_url && (
                        <>
                          <img
                            src={activeDetection.image_url}
                            alt={`Road surface frame for ${activeDetection.detection_id}`}
                            className="w-full h-full object-cover"
                          />
                          {framePreviewMode === 'annotated' && activeBbox && (
                            <div
                              className="absolute border-2 pointer-events-none"
                              style={{
                                left: `${activeBbox.leftPct}%`,
                                top: `${activeBbox.topPct}%`,
                                width: `${activeBbox.widthPct}%`,
                                height: `${activeBbox.heightPct}%`,
                                borderColor: classColor(activeDetection.class_name).hex,
                                backgroundColor: `${classColor(activeDetection.class_name).hex}22`,
                              }}
                            />
                          )}
                        </>
                      )
                    )}
                    <div className="absolute bottom-2 left-2 px-2 py-0.5 bg-slate-950/75 rounded font-mono text-[10px] text-white">
                      {activeDetection.image_width ?? 1280}×{activeDetection.image_height ?? 720} •{' '}
                      {framePreviewMode === 'annotated' ? 'Annotated' : 'Original'}
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => onOpenInExplorer(activeDetection.detection_id)}
                    className="text-xs text-[#2563EB] hover:underline flex items-center gap-1 font-medium"
                  >
                    <span>Open in Detection Explorer</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {onOpenInPotholeIntelligence && (
                <button
                  type="button"
                  onClick={() => onOpenInPotholeIntelligence(activeDetection.detection_id)}
                  className={cx(
                    'w-full py-2.5 px-4 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition-colors border',
                    activeDetection.class_name === 'pothole'
                      ? 'bg-[#0891B2] hover:bg-[#0E7490] text-white border-[#0891B2]'
                      : 'bg-sky-50 hover:bg-sky-100 text-[#0891B2] border-sky-200'
                  )}
                >
                  <Box className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {activeDetection.class_name === 'pothole'
                      ? 'Open in 3D Pothole Intelligence'
                      : 'Inspect in Pothole Intelligence Workspace'}
                  </span>
                </button>
              )}

              <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3.5 flex flex-col gap-2 text-xs">
                <div className="flex items-center justify-between pb-2 border-b border-[#E2E8F0]">
                  <span className="text-[#64748B]">GPS Coordinates</span>
                  <span className="font-mono text-[#172B4D] font-semibold">
                    {activeDetection.lat != null && activeDetection.lon != null
                      ? `${activeDetection.lat.toFixed(6)}° N, ${activeDetection.lon.toFixed(6)}° E`
                      : 'Not geotagged'}
                  </span>
                </div>
                <div className="flex items-center justify-between pb-2 border-b border-[#E2E8F0]">
                  <span className="text-[#64748B]">Associated Segment</span>
                  {activeDetection.segment_id ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSegmentId(activeDetection.segment_id)
                        setInspectorTab('segment')
                      }}
                      className="font-mono text-[#2563EB] font-semibold hover:underline"
                    >
                      {activeDetection.segment_id}{' '}
                      {activeSegment ? `(${bandStyle(activeSegment.band).label})` : ''}
                    </button>
                  ) : (
                    <span className="font-mono text-[#64748B]">Unmatched</span>
                  )}
                </div>
                <div className="flex items-center justify-between pb-2 border-b border-[#E2E8F0]">
                  <span className="text-[#64748B]">Severity / Extent</span>
                  <span className="font-mono text-[#172B4D]">
                    {classColor(activeDetection.class_name).priority} • bbox{' '}
                    {activeDetection.area_ratio != null
                      ? `${(activeDetection.area_ratio * 100).toFixed(2)}%`
                      : '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#64748B]">Timestamp</span>
                  <span className="font-mono text-[#172B4D] text-[11px]">
                    {formatUtcToIst(activeDetection.utc_time)}
                  </span>
                </div>
              </div>

              <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-lg flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-[11px] text-[#92400E] m-0 leading-relaxed">
                  Monocular dashcam detection (YOLO bbox only). Physical depth and volume require
                  on-site measurement or interactive simulation in Pothole Intelligence.
                </p>
              </div>

              <div className="flex flex-col gap-2 mt-auto pt-1">
                <button
                  type="button"
                  onClick={() => onFlagWorkOrder(activeDetection.detection_id)}
                  className={cx(
                    'w-full py-2 px-4 text-xs font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors',
                    flaggedIds.has(activeDetection.detection_id)
                      ? 'bg-[#16A34A] text-white'
                      : 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
                  )}
                >
                  <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {flaggedIds.has(activeDetection.detection_id)
                      ? 'Flagged for Field Verification'
                      : 'Flag for Maintenance Verification'}
                  </span>
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleExportGeoJSON}
                    className="py-2 px-3 bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] text-[#172B4D] text-xs font-medium rounded-lg flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
                    <span>Export GeoJSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!filteredDetections.length) return
                      const next = (activeIndex + 1) % filteredDetections.length
                      const target = filteredDetections[next]
                      onSelectDetectionId(target.detection_id)
                      if (target.lat != null && target.lon != null && mapRef.current) {
                        mapRef.current.easeTo({ center: [target.lon, target.lat], duration: 400 })
                      }
                    }}
                    className="py-2 px-3 bg-white hover:bg-blue-50 border border-[#E2E8F0] text-[#2563EB] text-xs font-semibold rounded-lg flex items-center justify-center gap-1"
                  >
                    <span>Next Defect</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="p-6 text-xs text-[#64748B]">
            No detections match the current map filters.
          </div>
        )}
      </aside>
    </div>
  )
}
