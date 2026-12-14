import { useMemo, useState } from 'react'
import { AlertCircle, CheckCircle2, Cpu, Eye, XCircle } from 'lucide-react'
import type { FieldEvalResponse } from '../types'
import { cx, formatClassShort } from '../lib/utils'

interface ModelEvalProps {
  evalData: FieldEvalResponse | null
  loading: boolean
  error: string | null
}

export default function ModelEval({ evalData, loading, error }: ModelEvalProps) {
  const [verdictFilter, setVerdictFilter] = useState<'all' | 'tp' | 'fp'>('all')
  const [splitFilter, setSplitFilter] = useState<'test' | 'val'>('test')

  const ev = evalData?.eval_results
  const comparisonRows = useMemo(() => {
    return (evalData?.model_comparison ?? []).filter((r) => r.split === splitFilter)
  }, [evalData, splitFilter])

  const reviewItems = useMemo(() => {
    const items = evalData?.manual_review ?? []
    if (verdictFilter === 'all') return items
    return items.filter((r) => r.verdict === verdictFilter)
  }, [evalData, verdictFilter])

  const tpCount = (evalData?.manual_review ?? []).filter((r) => r.verdict === 'tp').length
  const totalReview = (evalData?.manual_review ?? []).length

  return (
    <div className="flex flex-col w-full bg-[#F5F7FA]">
      <div className="bg-white px-6 py-5 border-b border-[#E2E8F0]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="font-mono text-[11px] font-bold text-[#2563EB] uppercase tracking-wider">
                Model Quality &amp; Domain Validation
              </span>
              <span className="px-2 py-0.5 rounded bg-blue-50 text-[#2563EB] font-mono text-[10px] font-semibold border border-blue-100">
                MLflow + Manual Audit
              </span>
            </div>
            <h1 className="text-xl font-bold text-[#172B4D] m-0">
              Model Evaluation &amp; Benchmark Integrity
            </h1>
            <p className="text-xs text-[#64748B] m-0 mt-0.5">
              Verified metrics from <code className="font-mono">docs/model_comparison.csv</code>,{' '}
              <code className="font-mono">docs/eval_results.json</code>, and{' '}
              <code className="font-mono">docs/manual_review.csv</code>.
            </p>
          </div>
          {ev && (
            <span className="font-mono text-xs px-3 py-1.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[#172B4D]">
              Active Weights: <strong>{ev.weights}</strong>
            </span>
          )}
        </div>
      </div>

      <div className="p-6 flex flex-col gap-6">
        {loading && (
          <div className="bg-white p-6 rounded-lg border border-[#E2E8F0] text-xs text-[#64748B]">
            Loading evaluation artifacts...
          </div>
        )}
        {error && (
          <div className="bg-red-50 p-4 rounded-lg border border-red-200 text-xs text-[#991B1B] flex items-center gap-2">
            <AlertCircle className="w-4 h-4" aria-hidden="true" />
            <span>Failed to load evaluation data: {error}</span>
          </div>
        )}

        {/* 4 Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="bg-white p-5 rounded-lg border border-[#E2E8F0]">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase text-[#64748B]">
              <span>RDD2022 India Baseline</span>
              <Cpu className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
            </div>
            <div className="font-mono text-2xl font-bold text-[#172B4D] my-2">YOLOv8s</div>
            <div className="text-xs text-[#64748B] font-mono">
              Test mAP@50: <strong className="text-[#16A34A]">0.334</strong> (vs YOLO11s 0.320)
            </div>
          </div>

          <div className="bg-white p-5 rounded-lg border border-[#E2E8F0]">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase text-[#64748B]">
              <span>Bengaluru Zero-Shot</span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-[#92400E] border border-amber-200">
                Domain Shift
              </span>
            </div>
            <div className="font-mono text-2xl font-bold text-[#D97706] my-2">
              {ev ? ev.map50.toFixed(4) : '0.0156'}
            </div>
            <div className="text-xs text-[#64748B] font-mono">
              {ev?.n_images ?? 69} images • {ev?.n_boxes ?? 90} GT boxes (mAP@50)
            </div>
          </div>

          <div className="bg-white p-5 rounded-lg border border-[#E2E8F0]">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase text-[#64748B]">
              <span>Top-24 Manual Review</span>
              <Eye className="w-4 h-4 text-[#0891B2]" aria-hidden="true" />
            </div>
            <div className="font-mono text-2xl font-bold text-[#172B4D] my-2">
              {tpCount} / {totalReview || 24} TP
            </div>
            <div className="text-xs text-[#64748B] font-mono">
              {totalReview ? `${((tpCount / totalReview) * 100).toFixed(1)}%` : '45.8%'} real-clip
              precision
            </div>
          </div>

          <div className="bg-white p-5 rounded-lg border border-[#E2E8F0]">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase text-[#64748B]">
              <span>CPU Inference Speed</span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-[#2563EB]">
                imgsz 640
              </span>
            </div>
            <div className="font-mono text-2xl font-bold text-[#172B4D] my-2">
              {ev ? `${ev.inference_ms} ms` : '57.5 ms'}
            </div>
            <div className="text-xs text-[#64748B] font-mono">
              {ev ? `${ev.inference_fps} FPS` : '17.4 FPS'} on Bengaluru eval
            </div>
          </div>
        </div>

        {/* Model Comparison Table */}
        <section className="bg-white rounded-lg border border-[#E2E8F0] overflow-hidden">
          <div className="p-5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#172B4D] m-0">
                RDD2022 India: YOLOv8s vs YOLO11s Comparison
              </h2>
              <p className="text-xs text-[#64748B] m-0 mt-0.5">
                Per-class precision, recall, F1, mAP@50, and mAP@50-95
              </p>
            </div>
            <div className="flex items-center bg-[#F1F5F9] p-0.5 rounded-md border border-[#E2E8F0] text-xs">
              {(['test', 'val'] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setSplitFilter(sp)}
                  className={cx(
                    'px-3 py-1 rounded font-mono uppercase text-[11px]',
                    splitFilter === sp
                      ? 'bg-white text-[#2563EB] font-bold shadow-sm'
                      : 'text-[#64748B]'
                  )}
                >
                  {sp} split
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Model comparison table">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                  <th scope="col" className="py-3 px-4">Class</th>
                  <th scope="col" className="py-3 px-4">Prec v8s / 11s</th>
                  <th scope="col" className="py-3 px-4">Recall v8s / 11s</th>
                  <th scope="col" className="py-3 px-4">F1 v8s / 11s</th>
                  <th scope="col" className="py-3 px-4">mAP@50 v8s / 11s</th>
                  <th scope="col" className="py-3 px-4">mAP@50-95 v8s / 11s</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] font-mono">
                {comparisonRows.map((row) => {
                  const isAll = row.class === 'ALL'
                  return (
                    <tr
                      key={`${row.split}-${row.class}`}
                      className={cx(isAll ? 'bg-blue-50/40 font-bold' : 'hover:bg-[#F8FAFC]')}
                    >
                      <th scope="row" className="py-3 px-4 font-sans font-semibold text-[#172B4D]">
                        {isAll ? 'ALL CLASSES' : formatClassShort(row.class)}
                      </th>
                      <td className="py-3 px-4">
                        {row['precision v8s']} / <span className="text-[#64748B]">{row['precision 11s']}</span>
                      </td>
                      <td className="py-3 px-4">
                        {row['recall v8s']} / <span className="text-[#64748B]">{row['recall 11s']}</span>
                      </td>
                      <td className="py-3 px-4">
                        {row['f1 v8s']} / <span className="text-[#64748B]">{row['f1 11s']}</span>
                      </td>
                      <td className="py-3 px-4 text-[#2563EB] font-bold">
                        {row['mAP50 v8s']} / <span className="text-[#64748B] font-normal">{row['mAP50 11s']}</span>
                      </td>
                      <td className="py-3 px-4">
                        {row['mAP50_95 v8s']} / <span className="text-[#64748B]">{row['mAP50_95 11s']}</span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Zero-shot Bengaluru + Diagnostic Figures */}
        {evalData?.figures && Object.keys(evalData.figures).length > 0 && (
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {evalData.figures.confusion_matrix && (
              <div className="bg-white rounded-lg border border-[#E2E8F0] p-5">
                <h3 className="text-sm font-bold text-[#172B4D] m-0 mb-3">
                  Bengaluru Zero-Shot Confusion Matrix
                </h3>
                <img
                  src={evalData.figures.confusion_matrix}
                  alt="Bengaluru zero-shot confusion matrix"
                  className="w-full rounded border border-[#E2E8F0]"
                />
              </div>
            )}
            {evalData.figures.qualitative && (
              <div className="bg-white rounded-lg border border-[#E2E8F0] p-5">
                <h3 className="text-sm font-bold text-[#172B4D] m-0 mb-3">
                  Bengaluru Qualitative Evaluation Examples
                </h3>
                <img
                  src={evalData.figures.qualitative}
                  alt="Bengaluru qualitative evaluation examples"
                  className="w-full rounded border border-[#E2E8F0]"
                />
              </div>
            )}
          </section>
        )}

        {/* Manual Review Top-24 Audit Gallery */}
        <section className="bg-white rounded-lg border border-[#E2E8F0] p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#172B4D] m-0">
                Manual Audit: Top-24 Highest-Confidence Real Detections
              </h2>
              <p className="text-xs text-[#64748B] m-0 mt-0.5">
                Human review verdicts (<code className="font-mono">docs/manual_review.csv</code>):{' '}
                {tpCount} True Positives, {totalReview - tpCount} False Positives
              </p>
            </div>
            <div className="flex items-center gap-1.5 bg-[#F1F5F9] p-0.5 rounded-md border border-[#E2E8F0] text-xs">
              {(
                [
                  { key: 'all', label: `All (${totalReview})` },
                  { key: 'tp', label: `True Pos (${tpCount})` },
                  { key: 'fp', label: `False Pos (${totalReview - tpCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setVerdictFilter(tab.key)}
                  className={cx(
                    'px-2.5 py-1 rounded text-[11px] font-medium',
                    verdictFilter === tab.key
                      ? 'bg-white text-[#2563EB] font-semibold shadow-sm'
                      : 'text-[#64748B]'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {reviewItems.map((item) => {
              const isTp = item.verdict === 'tp'
              return (
                <div
                  key={item.rank}
                  className={cx(
                    'rounded-lg border overflow-hidden flex flex-col',
                    isTp ? 'border-emerald-200 bg-emerald-50/30' : 'border-red-200 bg-red-50/30'
                  )}
                >
                  <div className="relative aspect-video bg-slate-900">
                    {item.image_url && (
                      <img
                        src={item.image_url}
                        alt={`Manual review rank ${item.rank}`}
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                    )}
                    <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-slate-950/80 text-white font-mono text-[10px]">
                      #{item.rank}
                    </span>
                    <span
                      className={cx(
                        'absolute top-2 right-2 px-2 py-0.5 rounded font-mono text-[10px] font-bold flex items-center gap-1',
                        isTp ? 'bg-[#16A34A] text-white' : 'bg-[#DC2626] text-white'
                      )}
                    >
                      {isTp ? (
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                      ) : (
                        <XCircle className="w-3 h-3" aria-hidden="true" />
                      )}
                      {item.verdict.toUpperCase()}
                    </span>
                  </div>
                  <div className="p-2.5 flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#172B4D]">
                      {formatClassShort(item.class_name)}
                    </span>
                    <span className="font-mono text-[#64748B]">
                      {item.conf != null ? `${(item.conf * 100).toFixed(1)}%` : '—'}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      </div>
    </div>
  )
}
