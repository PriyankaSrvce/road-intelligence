import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  Download,
  MapPin,
  Printer,
  Shield,
  SlidersHorizontal,
} from 'lucide-react'
import type { FieldDetection, FieldRouteResponse, FieldSummary } from '../types'
import {
  bandStyle,
  classCode,
  classColor,
  cx,
  downloadBlob,
  formatClassLabel,
  formatClassShort,
} from '../lib/utils'

interface AnalyticsProps {
  summary: FieldSummary | null
  route: FieldRouteResponse | null
  detections: FieldDetection[]
}

export default function Analytics({ summary, route, detections }: AnalyticsProps) {
  const [classFilter, setClassFilter] = useState<string>('all')
  const [bandFilter, setBandFilter] = useState<string>('all')
  const [showTrack, setShowTrack] = useState(true)
  const [showMarkers, setShowMarkers] = useState(true)
  const [showBands, setShowBands] = useState(true)

  const filteredDetections = useMemo(() => {
    return detections.filter((d) => {
      if (classFilter !== 'all' && d.class_name !== classFilter) return false
      return true
    })
  }, [detections, classFilter])

  const filteredSegments = useMemo(() => {
    const segs = summary?.segments ?? []
    if (bandFilter === 'all') return segs
    return segs.filter((s) => (s.band || '').toLowerCase() === bandFilter)
  }, [summary, bandFilter])

  const poorCount =
    summary?.condition_distribution.find((b) => b.band === 'poor')?.count ?? 0
  const veryPoorCount =
    summary?.condition_distribution.find((b) => b.band === 'very_poor')?.count ?? 0
  const totalSegs = summary?.counts.segments ?? 0
  const distressedCount = poorCount + veryPoorCount
  const distressedPct = totalSegs ? ((distressedCount / totalSegs) * 100).toFixed(1) : '—'

  // SVG corridor projection for mini GIS panel
  const mapProjection = useMemo(() => {
    const coords = route?.geojson.geometry.coordinates ?? []
    const lons = coords.map((c) => c[0])
    const lats = coords.map((c) => c[1])
    const minLon = route?.bounds?.min_lon ?? (lons.length ? Math.min(...lons) : 77.48)
    const maxLon = route?.bounds?.max_lon ?? (lons.length ? Math.max(...lons) : 77.50)
    const minLat = route?.bounds?.min_lat ?? (lats.length ? Math.min(...lats) : 12.92)
    const maxLat = route?.bounds?.max_lat ?? (lats.length ? Math.max(...lats) : 12.97)
    const spanLon = Math.max(maxLon - minLon, 0.001)
    const spanLat = Math.max(maxLat - minLat, 0.001)
    const toXY = (lon: number, lat: number): [number, number] => [
      40 + ((lon - minLon) / spanLon) * 620,
      30 + ((maxLat - lat) / spanLat) * 240,
    ]
    const trackD = coords
      .filter((_, i) => i % 4 === 0 || i === coords.length - 1)
      .map(([lon, lat], i) => {
        const [x, y] = toXY(lon, lat)
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`
      })
      .join(' ')
    return { toXY, trackD }
  }, [route])

  // Donut computation for class distribution
  const radius = 38
  const circ = 2 * Math.PI * radius
  let accOffset = 0
  const totalDet = summary?.counts.detections ?? detections.length
  const classDonut = (summary?.class_distribution ?? []).map((c) => {
    const frac = totalDet > 0 ? c.count / totalDet : 0
    const dash = frac * circ
    const offset = -accOffset
    accOffset += dash
    return { ...c, dash, offset, color: classColor(c.class_name) }
  })

  const maxBinDefects = useMemo(() => {
    const bins = summary?.km_bins ?? []
    return Math.max(1, ...bins.map((b) => b.n_defects))
  }, [summary])

  const potholeCount =
    summary?.class_distribution.find((c) => c.class_name === 'pothole')?.count ?? 0
  const alligatorCount =
    summary?.class_distribution.find((c) => c.class_name === 'alligator_crack')?.count ?? 0
  const linearCrackCount =
    (summary?.class_distribution.find((c) => c.class_name === 'longitudinal_crack')?.count ?? 0) +
    (summary?.class_distribution.find((c) => c.class_name === 'transverse_crack')?.count ?? 0)

  const handleExportPriorityCsv = () => {
    const rows = [
      ['segment_id', 'start_km', 'end_km', 'length_m', 'score', 'band', 'n_defects', 'defect_density'],
      ...(summary?.segments ?? []).map((s) => [
        s.segment_id,
        s.start_km,
        s.end_km,
        s.length_m,
        s.score ?? '',
        s.band ?? '',
        s.n_defects,
        s.defect_density,
      ]),
    ]
    const csv = rows.map((r) => r.join(',')).join('\n')
    downloadBlob('urbanroadai_segment_priorities.csv', csv, 'text/csv')
  }

  const handleExportGeoJSON = () => {
    const fc = {
      type: 'FeatureCollection',
      features: (summary?.segments ?? []).map((s) => ({
        type: 'Feature',
        properties: {
          segment_id: s.segment_id,
          score: s.score,
          band: s.band,
          n_defects: s.n_defects,
          defect_density: s.defect_density,
        },
        geometry: {
          type: 'LineString',
          coordinates: s.coordinates,
        },
      })),
    }
    downloadBlob('urbanroadai_segments_analytics.geojson', JSON.stringify(fc, null, 2), 'application/geo+json')
  }

  return (
    <div className="flex flex-col w-full bg-[#F5F7FA]">
      {/* Header */}
      <div className="px-6 pt-6 pb-4 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1 font-mono text-[11px]">
              <span className="text-[#2563EB] uppercase font-bold tracking-wider">
                Spatial Telemetry Analytics
              </span>
              <span className="text-[#CBD5E1]">•</span>
              <span className="text-[#64748B]">
                {summary?.survey.survey_date ?? '2026-10-15'} • Live DB Sync
              </span>
            </div>
            <h1 className="text-2xl font-bold text-[#172B4D] tracking-tight m-0">
              Road Analytics &amp; Infrastructure Intelligence
            </h1>
            <p className="text-xs text-[#64748B] mt-0.5 m-0">
              Analyze detected surface defects, spatial distribution, condition-history patterns,
              and decision-support triage across surveyed 100m segments.
            </p>
          </div>

          <div className="flex items-center gap-2.5 no-print">
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#2563EB] text-xs font-semibold"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Print / PDF View</span>
            </button>
            <button
              type="button"
              onClick={handleExportGeoJSON}
              disabled={!summary}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#2563EB] text-white hover:bg-[#1D4ED8] text-xs font-semibold disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export GeoJSON Layer</span>
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="p-3.5 bg-white rounded-lg border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-1.5 rounded">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
              <label htmlFor="ana-class" className="text-[10px] font-bold uppercase text-[#64748B]">
                Defect Class
              </label>
              <select
                id="ana-class"
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value)}
                className="bg-transparent text-xs font-semibold text-[#172B4D] focus:outline-none"
              >
                <option value="all">All Classes (4 Types)</option>
                <option value="pothole">Potholes (D40)</option>
                <option value="alligator_crack">Alligator Cracks (D20)</option>
                <option value="longitudinal_crack">Longitudinal Cracks (D00)</option>
                <option value="transverse_crack">Transverse Cracks (D10)</option>
              </select>
            </div>

            <div className="flex items-center gap-2 bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-1.5 rounded">
              <label htmlFor="ana-band" className="text-[10px] font-bold uppercase text-[#64748B]">
                Condition Band
              </label>
              <select
                id="ana-band"
                value={bandFilter}
                onChange={(e) => setBandFilter(e.target.value)}
                className="bg-transparent text-xs font-semibold text-[#172B4D] focus:outline-none"
              >
                <option value="all">All Bands ({totalSegs})</option>
                <option value="good">Good</option>
                <option value="fair">Fair</option>
                <option value="poor">Poor</option>
                <option value="very_poor">Very Poor</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2 font-mono text-[11px] text-[#64748B]">
            <span className="px-2 py-1 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
              {summary?.corridor.trackpoints.toLocaleString() ?? '1,777'} GNSS PTS (STD-GPS)
            </span>
            <span className="px-2 py-1 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
              {summary?.counts.images ?? 822} VIDEO FRAMES
            </span>
          </div>
        </div>
      </div>

      {/* 4 Analytical KPI Cards */}
      <div className="px-6 py-2 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-lg border border-[#E2E8F0] flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase text-[#64748B]">
              Total Detected Defects
            </span>
            <span className="font-mono text-[10px] bg-blue-50 text-[#2563EB] px-2 py-0.5 rounded font-semibold">
              [Verified DB]
            </span>
          </div>
          <div className="flex items-baseline gap-2 my-2">
            <span className="font-mono text-3xl font-bold text-[#172B4D]">
              {filteredDetections.length}
            </span>
            <span className="font-mono text-xs text-[#0891B2] font-medium">
              of {totalDet} total
            </span>
          </div>
          <div className="bg-[#F8FAFC] rounded px-2.5 py-1.5 text-xs text-[#64748B] flex justify-between">
            <span>Indexed Video Frames</span>
            <span className="font-mono font-semibold text-[#172B4D]">
              {summary?.counts.images ?? 822}
            </span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-lg border border-[#E2E8F0] flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase text-[#64748B]">
              Defect Density
            </span>
            <span className="font-mono text-[10px] bg-sky-50 text-[#0891B2] px-2 py-0.5 rounded font-semibold">
              [Calculated]
            </span>
          </div>
          <div className="flex items-baseline gap-2 my-2">
            <span className="font-mono text-3xl font-bold text-[#172B4D]">
              {summary?.defect_density_per_km ?? '—'}
            </span>
            <span className="text-xs text-[#64748B]">defects / km</span>
          </div>
          <div className="bg-[#F8FAFC] rounded px-2.5 py-1.5 text-xs text-[#64748B] truncate">
            Corridor length:{' '}
            <span className="font-mono font-semibold text-[#172B4D]">
              {summary?.corridor.distance_km.toFixed(2) ?? '8.33'} km
            </span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-lg border border-[#E2E8F0] flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase text-[#64748B]">
              Surveyed Segments
            </span>
            <span className="font-mono text-[10px] bg-blue-50 text-[#2563EB] px-2 py-0.5 rounded font-semibold">
              [Verified DB]
            </span>
          </div>
          <div className="flex items-baseline gap-2 my-2">
            <span className="font-mono text-3xl font-bold text-[#172B4D]">
              {filteredSegments.length}
            </span>
            <span className="text-xs text-[#64748B]">Sub-segments</span>
          </div>
          <div className="bg-[#F8FAFC] rounded px-2.5 py-1.5 text-xs text-[#64748B] flex justify-between">
            <span>Spatial Partition</span>
            <span className="font-mono font-semibold text-[#172B4D]">100m Nominal Step</span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-lg border border-[#E2E8F0] flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase text-[#64748B]">
              Condition Baseline
            </span>
            <span className="font-mono text-[10px] bg-amber-50 text-[#92400E] px-2 py-0.5 rounded font-semibold">
              [Calculated]
            </span>
          </div>
          <div className="flex items-baseline gap-2 my-2">
            <span className="font-mono text-3xl font-bold text-[#DC2626]">
              {distressedCount} / {totalSegs}
            </span>
            <span className="font-mono text-xs text-[#64748B]">
              Poor / Very Poor ({distressedPct}%)
            </span>
          </div>
          <div className="bg-red-50/70 rounded px-2.5 py-1.5 text-xs text-[#991B1B] truncate">
            {veryPoorCount} Very Poor • {poorCount} Poor segments
          </div>
        </div>
      </div>

      {/* Recorded Road Condition Distribution Strip */}
      <div className="px-6 py-4">
        <div className="bg-white rounded-lg border border-[#E2E8F0] p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-[#172B4D] m-0">
                Recorded Road Condition Distribution
              </h2>
              <span className="font-mono text-[10px] bg-blue-50 text-[#2563EB] px-2 py-0.5 rounded font-semibold">
                [Verified DB Record]
              </span>
            </div>
            <span className="text-xs text-[#64748B] italic">
              Condition-history category entries ({totalSegs} segments); not a validated ASTM D6433
              PCI score
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {(summary?.condition_distribution ?? []).map((item) => {
              const st = bandStyle(item.band)
              const subtitle =
                item.band === 'good'
                  ? 'Zero or minimal qualifying defects'
                  : item.band === 'fair'
                  ? 'Low defect density'
                  : item.band === 'poor'
                  ? 'Moderate cracking / surface wear'
                  : 'Potholes & severe alligator clusters'
              return (
                <div
                  key={item.band}
                  className="p-3 rounded bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col gap-1.5 border-l-4"
                  style={{ borderLeftColor: st.hex }}
                >
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="text-[#172B4D]">{st.label}</span>
                    <span className="font-mono" style={{ color: st.hex }}>
                      {item.count} seg ({item.pct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="w-full bg-[#E2E8F0] rounded-full h-2 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${item.pct}%`, backgroundColor: st.hex }}
                    />
                  </div>
                  <span className="font-mono text-[10px] text-[#64748B]">{subtitle}</span>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Main Two-Column Analytical Workspace */}
      <div className="px-6 pb-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 Cols */}
        <div className="lg:col-span-7 flex flex-col gap-6">
          {/* Geospatial Defect Distribution Panel */}
          <div className="bg-white rounded-lg border border-[#E2E8F0] p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <MapPin className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
                  <h2 className="text-base font-bold text-[#172B4D] m-0">
                    Geospatial Defect Distribution
                  </h2>
                  <span className="font-mono text-[10px] bg-sky-50 text-[#0891B2] px-2 py-0.5 rounded font-semibold">
                    [{filteredDetections.length} / {summary?.corridor.distance_km.toFixed(2) ?? '8.33'} km]
                  </span>
                </div>
                <p className="text-xs text-[#64748B] m-0 mt-0.5">
                  Corridor track and geotagged detections along Jnana Ganga Nagar → RVCE
                </p>
              </div>
              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[#64748B] font-semibold">
                EPSG:4326 WGS84
              </span>
            </div>

            <div className="relative w-full h-72 rounded-lg overflow-hidden bg-[#F8FAFC] border border-[#E2E8F0]">
              <svg viewBox="0 0 700 300" className="w-full h-full">
                {showBands &&
                  filteredSegments.map((seg) => {
                    if (seg.coordinates.length < 2) return null
                    const d = seg.coordinates
                      .map(([lon, lat], i) => {
                        const [x, y] = mapProjection.toXY(lon, lat)
                        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`
                      })
                      .join(' ')
                    return (
                      <path
                        key={seg.segment_id}
                        d={d}
                        fill="none"
                        stroke={bandStyle(seg.band).hex}
                        strokeWidth="6"
                        strokeOpacity="0.65"
                        strokeLinecap="round"
                      />
                    )
                  })}
                {showTrack && mapProjection.trackD && (
                  <path
                    d={mapProjection.trackD}
                    fill="none"
                    stroke="#0891B2"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                )}
                {showMarkers &&
                  filteredDetections.map((d) => {
                    if (d.lat == null || d.lon == null) return null
                    const [x, y] = mapProjection.toXY(d.lon, d.lat)
                    return (
                      <circle
                        key={d.detection_id}
                        cx={x}
                        cy={y}
                        r="3.2"
                        fill={classColor(d.class_name).hex}
                        fillOpacity="0.85"
                        stroke="#fff"
                        strokeWidth="0.8"
                      />
                    )
                  })}
              </svg>

              {/* Floating Map Layer Controls */}
              <div className="absolute top-3 left-3 bg-white/95 rounded-lg p-2 shadow-sm border border-[#E2E8F0] flex flex-col gap-1 text-[11px] font-mono">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showTrack}
                    onChange={(e) => setShowTrack(e.target.checked)}
                    className="accent-[#0891B2]"
                  />
                  <span>Corridor Track ({route?.point_count ?? 1777} pts)</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showMarkers}
                    onChange={(e) => setShowMarkers(e.target.checked)}
                    className="accent-[#2563EB]"
                  />
                  <span>Defect Markers ({filteredDetections.length})</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showBands}
                    onChange={(e) => setShowBands(e.target.checked)}
                    className="accent-[#16A34A]"
                  />
                  <span>100m Segment Bands ({filteredSegments.length})</span>
                </label>
                <label className="flex items-center gap-1.5 opacity-60 cursor-not-allowed">
                  <input type="checkbox" disabled />
                  <span>[Not Implemented] KDE Heatmap</span>
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3.5 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-bold text-[#172B4D]">Survey Telemetry Baseline</span>
                  <span className="font-mono text-[10px] bg-blue-50 text-[#2563EB] px-1.5 py-0.5 rounded font-semibold">
                    [Verified DB]
                  </span>
                </div>
                <p className="text-[11px] text-[#64748B] m-0 leading-relaxed">
                  1,777 standard GNSS waypoints matched to 84 × 100m track segments with{' '}
                  {totalDet} YOLOv8s surface detections.
                </p>
              </div>
              <div className="p-3.5 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-bold text-[#172B4D]">
                    Spatial Clustering (DBSCAN / KDE)
                  </span>
                  <span className="font-mono text-[10px] bg-amber-50 text-[#92400E] px-1.5 py-0.5 rounded font-semibold">
                    [Not Implemented]
                  </span>
                </div>
                <p className="text-[11px] text-[#64748B] m-0 leading-relaxed">
                  Density clustering is not yet implemented in the backend. Detections are plotted
                  at raw matched GPS coordinates.
                </p>
              </div>
            </div>
          </div>

          {/* Linear Distress Profile Along Chainage (Real 1 km bins from 84 segments!) */}
          <div className="bg-white rounded-lg border border-[#E2E8F0] p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#172B4D] m-0">
                  Linear Distress Profile Along Chainage
                </h2>
                <p className="text-xs text-[#64748B] m-0 mt-0.5">
                  Aggregated from the 84 × 100m GPX track chunks in{' '}
                  <code className="font-mono">roads_real.db</code>
                </p>
              </div>
              <span className="font-mono text-xs bg-blue-50 text-[#2563EB] font-semibold px-2.5 py-1 rounded">
                Mean: {summary?.defect_density_per_km ?? '—'} def/km
              </span>
            </div>

            <div className="flex flex-col gap-2.5">
              {(summary?.km_bins ?? []).map((bin) => {
                const widthPct = Math.round((bin.n_defects / maxBinDefects) * 100)
                const st = bandStyle(bin.worst_band)
                return (
                  <div key={bin.label} className="flex items-center gap-3 font-mono text-xs">
                    <span className="w-24 text-right text-[#64748B] shrink-0">{bin.label}</span>
                    <div className="flex-1 bg-[#F8FAFC] border border-[#E2E8F0] rounded h-7 relative overflow-hidden flex items-center px-2.5">
                      <div
                        className="absolute left-0 top-0 bottom-0 opacity-20"
                        style={{ width: `${widthPct}%`, backgroundColor: st.hex }}
                      />
                      <div className="relative z-10 w-full flex items-center justify-between">
                        <span className="font-semibold text-[#172B4D]">
                          {bin.n_defects} defects ({bin.defects_per_km}/km)
                        </span>
                        <span
                          className="text-[10px] px-1.5 py-0.5 rounded font-semibold border"
                          style={{
                            color: st.hex,
                            borderColor: `${st.hex}44`,
                            backgroundColor: '#FFFFFF',
                          }}
                        >
                          Worst: {st.label} • Mean score {bin.mean_score ?? '—'}
                        </span>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* Right 5 Cols */}
        <div className="lg:col-span-5 flex flex-col gap-6">
          {/* Defect Classification Distribution Donut */}
          <div className="bg-white rounded-lg border border-[#E2E8F0] p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#172B4D] m-0">
                Defect Classification Distribution
              </h2>
              <span className="font-mono text-[10px] bg-blue-50 text-[#2563EB] px-2 py-0.5 rounded font-semibold">
                [YOLOv8s-RDD]
              </span>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-5 bg-[#F8FAFC] p-4 rounded-lg border border-[#E2E8F0]">
              <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
                <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
                  <circle
                    cx="50"
                    cy="50"
                    r={radius}
                    fill="transparent"
                    stroke="#E2E8F0"
                    strokeWidth="12"
                  />
                  {classDonut.map((c) => (
                    <circle
                      key={c.class_name}
                      cx="50"
                      cy="50"
                      r={radius}
                      fill="transparent"
                      stroke={c.color.hex}
                      strokeDasharray={`${c.dash} ${circ}`}
                      strokeDashoffset={c.offset}
                      strokeWidth="12"
                    />
                  ))}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="font-mono text-lg font-bold text-[#172B4D]">{totalDet}</span>
                  <span className="font-mono text-[10px] text-[#64748B] uppercase">Defects</span>
                </div>
              </div>

              <div className="flex flex-col gap-1.5 w-full font-mono text-[11px]">
                {classDonut.map((c) => (
                  <div key={c.class_name} className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[#172B4D]">
                      <span
                        className="w-2.5 h-2.5 rounded-sm"
                        style={{ backgroundColor: c.color.hex }}
                      />
                      <span>
                        {formatClassShort(c.class_name)} ({classCode(c.class_name)})
                      </span>
                    </span>
                    <span className="font-semibold" style={{ color: c.color.hex }}>
                      {c.count} ({c.pct.toFixed(1)}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              {classDonut.map((c) => (
                <div
                  key={c.class_name}
                  className="p-2.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="font-mono text-[11px] px-1.5 py-0.5 rounded font-bold text-white"
                      style={{ backgroundColor: c.color.hex }}
                    >
                      {classCode(c.class_name)}
                    </span>
                    <span className="font-semibold text-[#172B4D]">
                      {formatClassLabel(c.class_name)}
                    </span>
                  </div>
                  <div className="text-right font-mono text-[11px]">
                    <div className="font-semibold text-[#172B4D]">{c.count} detections</div>
                    <div className="text-[#64748B]">
                      Mean conf: {c.mean_conf != null ? `${(c.mean_conf * 100).toFixed(1)}%` : '—'}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Maintenance Prioritization Matrix */}
          <div className="bg-white rounded-lg border border-[#E2E8F0] p-5 flex flex-col gap-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-[#172B4D] m-0">
                  Maintenance Prioritization Matrix
                </h2>
                <span className="font-mono text-[10px] bg-blue-50 text-[#2563EB] px-2 py-0.5 rounded font-semibold">
                  [Decision Support]
                </span>
              </div>
              <p className="text-xs text-[#64748B] m-0 mt-0.5">
                Explainable triage based on verified defect counts and recorded condition bands
                (not approved municipal work orders).
              </p>
            </div>

            <div className="flex flex-col gap-2.5">
              <div className="p-3 rounded-lg bg-red-50/70 border border-red-200 border-l-4 border-l-[#DC2626]">
                <div className="flex items-center justify-between font-mono text-xs font-bold text-[#DC2626]">
                  <span>HIGH DISTRESS: POTHOLES (D40)</span>
                  <span>{potholeCount} Detections</span>
                </div>
                <p className="text-[11px] text-[#434655] m-0 mt-1 leading-relaxed">
                  Observed across {veryPoorCount} Very Poor segments. Candidate for localized
                  cold-mix/asphalt patching after physical verification.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-cyan-50/70 border border-cyan-200 border-l-4 border-l-[#0891B2]">
                <div className="flex items-center justify-between font-mono text-xs font-bold text-[#0891B2]">
                  <span>FATIGUE CRACKING (D20)</span>
                  <span>{alligatorCount} Detections</span>
                </div>
                <p className="text-[11px] text-[#434655] m-0 mt-1 leading-relaxed">
                  Dominant surface distress class in Bengaluru field run. Candidate for overlay or
                  base inspection in Poor/Very Poor chunks.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] border-l-4 border-l-[#2563EB]">
                <div className="flex items-center justify-between font-mono text-xs font-bold text-[#2563EB]">
                  <span>LINEAR CRACKS (D00 + D10)</span>
                  <span>{linearCrackCount} Detections</span>
                </div>
                <p className="text-[11px] text-[#434655] m-0 mt-1 leading-relaxed">
                  Preventative crack-sealing candidates to slow water ingress during monsoon
                  cycles.
                </p>
              </div>
            </div>

            <div className="p-3 rounded bg-[#F8FAFC] border border-[#E2E8F0] flex items-start gap-2 text-[11px] text-[#64748B]">
              <Shield className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong className="text-[#172B4D]">Scientific Limitation:</strong> Image-based
                surface assessment only. Physical depth, tonnage, and subgrade strength are{' '}
                <strong>Not Available</strong>.
              </span>
            </div>

            <div className="p-3 rounded bg-[#FFFBEB] border border-[#FDE68A] flex items-start gap-2 text-[11px] text-[#92400E]">
              <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Manual review of the top-24 confidence detections found 11/24 true positives (45.8%
                precision) — verify before field dispatch.
              </span>
            </div>

            <button
              type="button"
              onClick={handleExportPriorityCsv}
              disabled={!summary}
              className="w-full py-2.5 px-4 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export Segment Priority CSV (84 Segments)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
