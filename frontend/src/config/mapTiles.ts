/**
 * MapLibre GL JS basemap tile sources for UrbanRoadAI.
 *
 * Standard OpenStreetMap raster tiles supply street geometry, road names,
 * and landmarks, NOT aerial/satellite imagery. Satellite imagery uses an
 * independent configurable XYZ provider via VITE_SATELLITE_TILE_URL.
 */

export type MapBasemapId = 'streets' | 'satellite' | 'hybrid'

export interface TileLayerConfig {
  id: MapBasemapId
  label: string
  description: string
  streetTiles?: string[]
  satelliteTiles?: string[]
  labelsTiles?: string[]
  attribution: string
  maxZoom: number
}

const OSM_STREET_URL =
  import.meta.env.VITE_OSM_STREET_TILE_URL ||
  'https://tile.openstreetmap.org/{z}/{x}/{y}.png'

// Default: Esri World Imagery (no API key needed for evaluation; subject to Esri attribution & usage terms).
// Override via VITE_SATELLITE_TILE_URL & VITE_SATELLITE_ATTRIBUTION (e.g. MapTiler Satellite / Sentinel / enterprise WMTS).
const SATELLITE_TILE_URL =
  import.meta.env.VITE_SATELLITE_TILE_URL ||
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'

const SATELLITE_ATTRIBUTION =
  import.meta.env.VITE_SATELLITE_ATTRIBUTION ||
  'Imagery © Esri, Maxar, Earthstar Geographics, USDA FSA, USGS'

const HYBRID_LABELS_URL =
  import.meta.env.VITE_HYBRID_LABELS_TILE_URL ||
  'https://basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}.png'

export const MAP_TILE_CONFIGS: Record<MapBasemapId, TileLayerConfig> = {
  streets: {
    id: 'streets',
    label: 'OSM Street',
    description: 'OpenStreetMap detailed street names, road network & landmarks',
    streetTiles: [OSM_STREET_URL],
    attribution: '© OpenStreetMap contributors (ODbL)',
    maxZoom: 19,
  },
  satellite: {
    id: 'satellite',
    label: 'Satellite',
    description: 'Configured aerial/satellite imagery layer (non-OSM provider)',
    satelliteTiles: [SATELLITE_TILE_URL],
    attribution: SATELLITE_ATTRIBUTION,
    maxZoom: 19,
  },
  hybrid: {
    id: 'hybrid',
    label: 'Hybrid',
    description: 'Satellite imagery combined with street names & road labels',
    satelliteTiles: [SATELLITE_TILE_URL],
    labelsTiles: [HYBRID_LABELS_URL],
    attribution: `${SATELLITE_ATTRIBUTION} | Labels © CARTO, © OpenStreetMap`,
    maxZoom: 19,
  },
}
