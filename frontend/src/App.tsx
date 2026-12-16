import { useCallback, useEffect, useMemo, useState } from 'react'
import Sidebar from './components/Sidebar'
import TopBar from './components/TopBar'
import CommandPalette from './components/CommandPalette'
import Overview from './pages/Overview'
import RoadInspection from './pages/RoadInspection'
import MapView from './pages/MapView'
import PotholeIntelligence from './pages/PotholeIntelligence'
import Detections from './pages/Detections'
import Surveys from './pages/Surveys'
import Analytics from './pages/Analytics'
import ModelEval from './pages/ModelEval'
import Reports from './pages/Reports'
import Settings from './pages/Settings'
import {
  useApiHealth,
  useFieldDetections,
  useFieldEval,
  useFieldRoute,
  useFieldSummary,
  useFieldSurveys,
} from './hooks/useApi'
import type {
  CorridorOption,
  FieldDetection,
  InspectionResultsResponse,
  PageKey,
  TriageDecision,
} from './types'
import { getInspectionCorridors } from './services/api'

const TRIAGE_STORAGE_KEY = 'urbanroadai_triage_v1'

const PAGE_TO_PATH: Record<PageKey, string> = {
  Overview: '/',
  'Road Inspection': '/inspection',
  'Geospatial Map': '/map',
  'Pothole Intelligence': '/pothole-intelligence',
  'Detection Explorer': '/detections',
  Surveys: '/surveys',
  Analytics: '/analytics',
  'Model Evaluation': '/evaluation',
  Reports: '/reports',
  Settings: '/settings',
}

function pageFromPathname(pathname: string): PageKey {
  const norm = pathname.replace(/\/+$/, '') || '/'
  const entry = Object.entries(PAGE_TO_PATH).find(([, path]) => path === norm)
  return (entry?.[0] as PageKey | undefined) ?? 'Overview'
}

function mapInspectionToFieldDetections(
  res: InspectionResultsResponse
): FieldDetection[] {
  return res.detections.map((d) => ({
    detection_id: d.detection_id,
    path: d.frame_id,
    clip_file: res.inspection.name,
    t_s: d.t_s,
    utc_time: d.captured_at || res.inspection.inspection_date,
    lat: d.lat,
    lon: d.lon,
    speed_kmh: null,
    class_id: String(d.class_id),
    class_name: d.class_name,
    conf: d.confidence,
    x1: d.x_min,
    y1: d.y_min,
    x2: d.x_max,
    y2: d.y_max,
    area_ratio: d.area_ratio,
    gps_quality: d.gps_tagged ? d.gps_source : 'not_geotagged',
    data_source: 'real',
    image_url: d.original_url,
    annotated_url: d.annotated_url,
    image_width: d.image_width,
    image_height: d.image_height,
    gps_tagged: d.gps_tagged,
    gps_source: d.gps_source,
    segment_id: d.segment_id,
  }))
}

export default function App() {
  const [page, setPageState] = useState<PageKey>(() =>
    pageFromPathname(window.location.pathname)
  )
  const [mobileOpen, setMobileOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [selectedDetectionId, setSelectedDetectionId] = useState<string | null>(null)
  const [selectedAreaId, setSelectedAreaId] = useState<string>('ALL')
  const [selectedSurveyId, setSelectedSurveyId] = useState<string>('ALL')
  const [areas, setAreas] = useState<CorridorOption[]>([])
  const [activeInspection, setActiveInspection] =
    useState<InspectionResultsResponse | null>(null)
  const [triageMap, setTriageMap] = useState<Record<string, TriageDecision>>(() => {
    try {
      const saved = localStorage.getItem(TRIAGE_STORAGE_KEY)
      return saved ? (JSON.parse(saved) as Record<string, TriageDecision>) : {}
    } catch {
      return {}
    }
  })

  const { online, health, recheck } = useApiHealth()
  const summaryState = useFieldSummary()
  const detectionsState = useFieldDetections(500)
  const surveysState = useFieldSurveys()
  const routeState = useFieldRoute()
  const evalState = useFieldEval()

  const corridorDetections = detectionsState.data?.items ?? []

  const inspectionDetections = useMemo(() => {
    if (!activeInspection) return null
    return mapInspectionToFieldDetections(activeInspection)
  }, [activeInspection])

  const setPage = useCallback((nextPage: PageKey) => {
    setPageState(nextPage)
    const targetPath = PAGE_TO_PATH[nextPage] ?? '/'
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath)
    }
  }, [])

  // Sync browser back/forward navigation
  useEffect(() => {
    const onPopState = () => {
      setPageState(pageFromPathname(window.location.pathname))
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    getInspectionCorridors()
      .then((res) => setAreas(res.items))
      .catch(() => {})
  }, [])

  // Update browser <title> on navigation for accessibility (WCAG 2.4.2)
  useEffect(() => {
    document.title = `${page} | UrbanRoadAI Precision GIS`
  }, [page])

  // Global Ctrl+K / Cmd+K shortcut for Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const handleSetTriage = (id: string, decision: TriageDecision) => {
    setTriageMap((prev) => {
      const next = { ...prev, [id]: decision }
      try {
        localStorage.setItem(TRIAGE_STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Ignore storage quota errors
      }
      return next
    })
  }

  const handleFlagWorkOrder = (id: string) => {
    handleSetTriage(id, 'work_order')
  }

  const flaggedIds = new Set(
    Object.entries(triageMap)
      .filter(([, v]) => v === 'work_order')
      .map(([k]) => k)
  )

  const handleSelectDetectionAndNavigate = (id: string, targetPage: PageKey) => {
    setSelectedDetectionId(id)
    setPage(targetPage)
  }

  const handleOpenInspectionIn = (
    res: InspectionResultsResponse,
    targetPage: 'Geospatial Map' | 'Detection Explorer'
  ) => {
    setActiveInspection(res)
    setSelectedAreaId(res.inspection.corridor_id || 'ALL')
    setSelectedSurveyId(res.inspection.inspection_id)
    const firstDet = res.detections[0]?.detection_id ?? null
    setSelectedDetectionId(firstDet)
    setPage(targetPage)
  }

  const handleRefreshAll = () => {
    recheck()
    summaryState.refresh()
    detectionsState.refresh()
    surveysState.refresh()
    routeState.refresh()
    evalState.refresh()
    getInspectionCorridors()
      .then((res) => setAreas(res.items))
      .catch(() => {})
  }

  const displayedDetections = inspectionDetections ?? corridorDetections
  const inspectionScope = activeInspection
    ? {
        inspectionId: activeInspection.inspection.inspection_id,
        name: activeInspection.inspection.name,
        onClear: () => {
          setActiveInspection(null)
          setSelectedDetectionId(null)
        },
      }
    : null

  return (
    <div className="min-h-dvh bg-[#F5F7FA] text-[#172B4D]">
      <Sidebar
        page={page}
        onSelect={setPage}
        summary={summaryState.data}
        online={online}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="lg:pl-64 flex flex-col min-h-dvh">
        <TopBar
          page={page}
          online={online}
          summary={summaryState.data}
          areas={areas}
          selectedAreaId={selectedAreaId}
          onChangeAreaId={(area) => {
            setSelectedAreaId(area)
            setSelectedSurveyId('ALL')
          }}
          onOpenSearch={() => setSearchOpen(true)}
          onOpenMobileMenu={() => setMobileOpen(true)}
          onNavigate={setPage}
        />

        <main className="flex-1 flex flex-col min-w-0">
          {page === 'Overview' && (
            <Overview
              summary={summaryState.data}
              detections={corridorDetections}
              loading={summaryState.loading}
              error={summaryState.error}
              online={online}
              onRefresh={handleRefreshAll}
              onNavigate={setPage}
              onSelectDetection={handleSelectDetectionAndNavigate}
            />
          )}

          {page === 'Road Inspection' && (
            <RoadInspection
              onOpenInMap={(res) => handleOpenInspectionIn(res, 'Geospatial Map')}
              onOpenInExplorer={(res) => handleOpenInspectionIn(res, 'Detection Explorer')}
              onOpenInPotholeIntelligence={(detId, res) => {
                setActiveInspection(res)
                setSelectedAreaId(res.inspection.corridor_id || 'ALL')
                setSelectedSurveyId(res.inspection.inspection_id)
                setSelectedDetectionId(detId)
                setPage('Pothole Intelligence')
              }}
              onInspectionCompleted={handleRefreshAll}
            />
          )}

          {page === 'Geospatial Map' && (
            <MapView
              summary={summaryState.data}
              route={routeState.data}
              detections={displayedDetections}
              selectedDetectionId={selectedDetectionId}
              onSelectDetectionId={setSelectedDetectionId}
              onOpenInExplorer={(id) => handleSelectDetectionAndNavigate(id, 'Detection Explorer')}
              onOpenInPotholeIntelligence={(id) =>
                handleSelectDetectionAndNavigate(id, 'Pothole Intelligence')
              }
              onFlagWorkOrder={handleFlagWorkOrder}
              flaggedIds={flaggedIds}
              selectedAreaId={selectedAreaId}
              selectedSurveyId={selectedSurveyId}
              onChangeAreaId={setSelectedAreaId}
              onChangeSurveyId={setSelectedSurveyId}
              inspectionScope={inspectionScope}
            />
          )}

          {page === 'Pothole Intelligence' && (
            <PotholeIntelligence
              selectedDetectionId={selectedDetectionId}
              onSelectDetectionId={setSelectedDetectionId}
              onOpenInMap={(id) => handleSelectDetectionAndNavigate(id, 'Geospatial Map')}
              selectedAreaId={selectedAreaId}
              selectedSurveyId={selectedSurveyId}
              onChangeAreaId={setSelectedAreaId}
              onChangeSurveyId={setSelectedSurveyId}
            />
          )}

          {page === 'Detection Explorer' && (
            <Detections
              detections={displayedDetections}
              summary={summaryState.data}
              route={routeState.data}
              selectedDetectionId={selectedDetectionId}
              onSelectDetectionId={setSelectedDetectionId}
              onOpenInMap={(id) => handleSelectDetectionAndNavigate(id, 'Geospatial Map')}
              onOpenInPotholeIntelligence={(id) =>
                handleSelectDetectionAndNavigate(id, 'Pothole Intelligence')
              }
              triageMap={triageMap}
              onSetTriage={handleSetTriage}
              inspectionScope={inspectionScope}
            />
          )}

          {page === 'Surveys' && (
            <Surveys
              summary={summaryState.data}
              surveys={surveysState.data}
              onNavigate={setPage}
            />
          )}

          {page === 'Analytics' && (
            <Analytics
              summary={summaryState.data}
              route={routeState.data}
              detections={corridorDetections}
            />
          )}

          {page === 'Model Evaluation' && (
            <ModelEval
              evalData={evalState.data}
              loading={evalState.loading}
              error={evalState.error}
            />
          )}

          {page === 'Reports' && (
            <Reports
              summary={summaryState.data}
              route={routeState.data}
              detections={corridorDetections}
            />
          )}

          {page === 'Settings' && (
            <Settings
              health={health}
              online={online}
              summary={summaryState.data}
              onRecheckHealth={recheck}
              onResetTriage={() => {
                setTriageMap({})
                try {
                  localStorage.removeItem(TRIAGE_STORAGE_KEY)
                } catch {
                  // Ignore
                }
              }}
              triageCount={Object.keys(triageMap).length}
            />
          )}
        </main>
      </div>

      <CommandPalette
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        detections={corridorDetections}
        summary={summaryState.data}
        onSelectDetection={handleSelectDetectionAndNavigate}
        onSelectPage={setPage}
      />
    </div>
  )
}
