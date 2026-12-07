import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CheckCircle2, Loader2, MailX, ShieldAlert } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/Card'
import { unsubscribe } from '@/services/alertsApi'

/**
 * Unsubscribe confirmation page (/unsubscribe?token=<secure token>).
 * The link embedded in every alert email points here. Unsubscribing is
 * immediate and server-enforced: active=false plus queued notifications
 * are canceled in the same request.
 */
export function UnsubscribePage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'error'>('idle')
  const [message, setMessage] = useState('')
  const [autoStarted, setAutoStarted] = useState(false)

  const run = async (t: string) => {
    setState('working')
    try {
      const res = await unsubscribe(t)
      setMessage(res.message)
      setState('done')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unsubscribe failed. Please try again.')
      setState('error')
    }
  }

  // One-click unsubscribe: email links land here and we act immediately,
  // but only once per token presentation.
  useEffect(() => {
    if (!token || autoStarted) return
    setAutoStarted(true)
    void run(token)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  return (
    <div className="mx-auto max-w-md py-10">
      <Card>
        <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
          {state === 'idle' && !token ? (
            <>
              <ShieldAlert aria-hidden="true" className="size-8 text-unhealthy" />
              <h1 className="text-lg font-semibold text-ink">Unsubscribe link invalid</h1>
              <p className="text-sm leading-relaxed text-muted">
                This page needs a secure unsubscribe token — use the link included in an AirGuard
                Punjab alert email.
              </p>
            </>
          ) : state === 'working' ? (
            <>
              <Loader2 aria-hidden="true" className="size-8 animate-spin text-brand" />
              <p className="text-sm text-muted" role="status">
                Unsubscribing…
              </p>
            </>
          ) : state === 'done' ? (
            <>
              <CheckCircle2 aria-hidden="true" className="size-8 text-good" />
              <h1 className="text-lg font-semibold text-ink">You are unsubscribed</h1>
              <p className="text-sm leading-relaxed text-muted">{message}</p>
              <p className="text-xs text-faint">
                A confirmation email has been sent. Changed your mind? Subscribe again any time
                from the dashboard.
              </p>
            </>
          ) : (
            <>
              <MailX aria-hidden="true" className="size-8 text-unhealthy" />
              <h1 className="text-lg font-semibold text-ink">
                {state === 'error' ? 'Unsubscribe failed' : 'Unsubscribe from alerts?'}
              </h1>
              <p className="text-sm leading-relaxed text-muted">{message}</p>
              {token ? (
                <button
                  type="button"
                  onClick={() => void run(token)}
                  className="mt-1 inline-flex h-10 items-center gap-2 rounded-md bg-unhealthy px-4 text-sm font-medium text-white transition-colors hover:brightness-95 dark:text-bg"
                >
                  Unsubscribe from all alerts
                </button>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
