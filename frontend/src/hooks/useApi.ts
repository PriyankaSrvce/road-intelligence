import { useCallback, useEffect, useState } from 'react'
import {
  getFieldDetections,
  getFieldEval,
  getFieldRoute,
  getFieldSummary,
  getFieldSurveys,
  getHealth,
} from '../services/api'
import type {
  FieldDetectionsResponse,
  FieldEvalResponse,
  FieldRouteResponse,
  FieldSummary,
  FieldSurveysResponse,
  HealthResponse,
} from '../types'

interface AsyncState<T> {
  data: T | null
  loading: boolean
  error: string | null
  refresh: () => void
}

function useAsync<T>(fetcher: () => Promise<T>): AsyncState<T> {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  const refresh = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetcher()
      .then((res) => {
        if (!cancelled) {
          setData(res)
          setLoading(false)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'Request failed'
          setError(msg)
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [fetcher, tick])

  return { data, loading, error, refresh }
}

export function useApiHealth() {
  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [online, setOnline] = useState<boolean | null>(null)

  const check = useCallback(() => {
    getHealth()
      .then((res) => {
        setHealth(res)
        setOnline(true)
      })
      .catch(() => {
        setHealth(null)
        setOnline(false)
      })
  }, [])

  useEffect(() => {
    check()
  }, [check])

  return { online, health, recheck: check }
}

export function useFieldSummary() {
  const fetcher = useCallback(() => getFieldSummary(), [])
  return useAsync<FieldSummary>(fetcher)
}

export function useFieldDetections(limit = 500) {
  const fetcher = useCallback(() => getFieldDetections({ limit }), [limit])
  return useAsync<FieldDetectionsResponse>(fetcher)
}

export function useFieldSurveys() {
  const fetcher = useCallback(() => getFieldSurveys(), [])
  return useAsync<FieldSurveysResponse>(fetcher)
}

export function useFieldRoute() {
  const fetcher = useCallback(() => getFieldRoute(), [])
  return useAsync<FieldRouteResponse>(fetcher)
}

export function useFieldEval() {
  const fetcher = useCallback(() => getFieldEval(), [])
  return useAsync<FieldEvalResponse>(fetcher)
}
