import { useCallback, useEffect, useRef, useState } from 'react'

export interface QueryState<T> {
  data: T | null
  loading: boolean
  refreshing: boolean
  error: Error | null
  /** Re-runs the query (e.g., retry after an error). */
  reload: () => void
}

/**
 * Small async-data hook with loading / refreshing / error states.
 * The first-load skeleton is shown while the live API request is in flight.
 */
export function useServiceData<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  deps: unknown[],
): QueryState<T> {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const [nonce, setNonce] = useState(0)
  const hasData = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false
    if (hasData.current) setRefreshing(true)
    setError(null)

    fn(controller.signal)
      .then((result) => {
        if (cancelled) return
        setData(result)
        hasData.current = true
        setLoading(false)
        setRefreshing(false)
      })
      .catch((err: unknown) => {
        if (cancelled || controller.signal.aborted) return
        setError(err instanceof Error ? err : new Error('Something went wrong.'))
        setLoading(false)
        setRefreshing(false)
      })

    return () => {
      cancelled = true
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce])

  const reload = useCallback(() => {
    setNonce((n) => n + 1)
  }, [])

  return { data, loading, refreshing, error, reload }
}
