import { Database, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import type { FieldSummary, HealthResponse } from '../types'

interface SettingsProps {
  health: HealthResponse | null
  online: boolean | null
  summary: FieldSummary | null
  onRecheckHealth: () => void
  onResetTriage: () => void
  triageCount: number
}

export default function Settings({
  health,
  online,
  summary,
  onRecheckHealth,
  onResetTriage,
  triageCount,
}: SettingsProps) {
  return (
    <div className="flex flex-col w-full bg-[#F5F7FA]">
      <div className="bg-white px-6 py-5 border-b border-[#E2E8F0]">
        <span className="font-mono text-[11px] font-bold text-[#2563EB] uppercase tracking-wider">
          System Configuration
        </span>
        <h1 className="text-xl font-bold text-[#172B4D] m-0 mt-0.5">
          Platform Settings &amp; Data Integrity
        </h1>
        <p className="text-xs text-[#64748B] m-0 mt-0.5">
          Inspect live API connection, database backend, frozen RDD2022 class mapping, and session
          state.
        </p>
      </div>

      <div className="p-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white p-5 rounded-lg border border-[#E2E8F0] flex flex-col gap-4">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[#172B4D] m-0">Backend &amp; Database</h2>
            </div>
            <button
              type="button"
              onClick={onRecheckHealth}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#E2E8F0] text-xs font-medium text-[#172B4D] hover:bg-[#F8FAFC]"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#0891B2]" aria-hidden="true" />
              <span>Recheck</span>
            </button>
          </div>

          <div className="flex flex-col gap-2.5 text-xs">
            <div className="flex justify-between py-1.5 border-b border-[#F1F5F9]">
              <span className="text-[#64748B]">API Status</span>
              <span className="font-mono font-semibold text-[#172B4D]">
                {online ? 'Connected (HTTP 200)' : online === false ? 'Offline' : 'Checking...'}
              </span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-[#F1F5F9]">
              <span className="text-[#64748B]">Active DB Engine</span>
              <span className="font-mono font-semibold text-[#172B4D]">
                {health?.database ?? '—'}
              </span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-[#F1F5F9]">
              <span className="text-[#64748B]">Field Data Source</span>
              <span className="font-mono font-semibold text-[#172B4D]">
                {summary?.source ?? 'data/roads_real.db'}
              </span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="text-[#64748B]">CRS / Coordinate Datum</span>
              <span className="font-mono font-semibold text-[#172B4D]">EPSG:4326 (WGS 84)</span>
            </div>
          </div>
        </section>

        <section className="bg-white p-5 rounded-lg border border-[#E2E8F0] flex flex-col gap-4">
          <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3">
            <ShieldCheck className="w-4 h-4 text-[#0891B2]" aria-hidden="true" />
            <h2 className="text-sm font-bold text-[#172B4D] m-0">
              Data Integrity Contracts &amp; Session
            </h2>
          </div>

          <div className="flex flex-col gap-2 text-xs text-[#434655]">
            <p className="m-0">
              <strong>GNSS:</strong> {summary?.data_integrity.gnss_mode ?? 'Standard GNSS'}
            </p>
            <p className="m-0">
              <strong>Optical Sensor:</strong>{' '}
              {summary?.data_integrity.sensor_mode ?? 'Forward Monocular Dashcam'}
            </p>
            <p className="m-0">
              <strong>Confidence Calibration:</strong>{' '}
              {summary?.data_integrity.confidence_note ?? 'Uncalibrated model confidence'}
            </p>
            <p className="m-0">
              <strong>Condition Scoring:</strong>{' '}
              {summary?.data_integrity.condition_note ?? 'Non-ASTM project condition score'}
            </p>
          </div>

          <div className="pt-3 border-t border-[#F1F5F9] flex items-center justify-between gap-3">
            <span className="text-xs text-[#64748B]">
              Session triage decisions stored locally: <strong>{triageCount}</strong>
            </span>
            <button
              type="button"
              onClick={onResetTriage}
              disabled={triageCount === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-red-200 bg-red-50 text-[#DC2626] text-xs font-semibold hover:bg-red-100 disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear Session Triage</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}
