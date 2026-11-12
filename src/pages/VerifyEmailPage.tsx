import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Loader2, MailWarning, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, CardContent } from '@/components/ui/Card'
import { confirmVerifyEmail, validateVerifyEmail, type SubscriptionProfile } from '@/services/alertsApi'

/**
 * Email-verification landing page (email links point here: /verify-email?token=…).
 *
 * F-10: loading the page only VALIDATES the token. Email clients and security
 * scanners often prefetch links, so activation requires an explicit click that
 * POSTs the token, consuming it exactly once.
 */
export function VerifyEmailPage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [state, setState] = useState<'loading' | 'confirm' | 'submitting' | 'ok' | 'error'>(
    token ? 'loading' : 'error',
  )
  const [message, setMessage] = useState('The verification link is missing its token.')
  const [profile, setProfile] = useState<SubscriptionProfile | null>(null)
  const [manageUrl, setManageUrl] = useState<string | null>(null)
  // Guards the validation call against React StrictMode's double effect.
  const validateStartedRef = useRef(false)

  useEffect(() => {
    if (!token || validateStartedRef.current) return
    validateStartedRef.current = true
    setState('loading')
    validateVerifyEmail(token)
      .then(() => setState('confirm'))
      .catch((error: Error) => {
        setState('error')
        setMessage(error.message)
      })
  }, [token])

  async function confirm() {
    if (state === 'submitting') return
    setState('submitting')
    try {
      const res = await confirmVerifyEmail(token)
      setState('ok')
      setProfile(res.profile ?? null)
      if (res.manageUrl) {
        setManageUrl(res.manageUrl)
        try {
          window.history.replaceState(null, '', res.manageUrl)
        } catch {
          /* keep visible manageUrl link as fallback */
        }
      }
    } catch (error) {
      setState('error')
      setMessage(error instanceof Error ? error.message : 'This verification link could not be used.')
    }
  }

  return (
    <div className="mx-auto flex max-w-md flex-col items-stretch py-10">
      <Card>
        <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
          {state === 'loading' ? (
            <>
              <Loader2 aria-hidden="true" className="size-9 animate-spin text-brand" />
              <p className="text-[13.5px] text-muted">Checking your verification link…</p>
            </>
          ) : state === 'confirm' || state === 'submitting' ? (
            <>
              <ShieldCheck aria-hidden="true" className="size-9 text-brand" />
              <h1 className="text-[17px] font-bold text-ink">Confirm your subscription</h1>
              <p className="text-[13px] leading-relaxed text-muted">
                Click the button below to activate your AirGuard Punjab air-quality alerts for the
                coverage you selected.
              </p>
              <Button
                variant="primary"
                onClick={() => void confirm()}
                disabled={state === 'submitting'}
                className="mt-1"
              >
                {state === 'submitting' ? 'Activating…' : 'Activate alerts'}
              </Button>
            </>
          ) : state === 'ok' ? (
            <>
              <CheckCircle2 aria-hidden="true" className="size-9 text-good" />
              <h1 className="text-[17px] font-bold text-ink">Email verified</h1>
              <p className="text-[13px] leading-relaxed text-muted">
                {profile
                  ? `${profile.fullName}, your ${profile.coverageType === 'all' ? 'All Punjab' : 'division'} alerts are now active. You'll only receive emails for the coverage you selected.`
                  : 'Your alerts are now active for your selected coverage.'}
              </p>
              {manageUrl ? (
                <a
                  href={manageUrl}
                  className="mt-1 inline-flex h-10 items-center gap-2 rounded-xl bg-brand px-4 text-[13px] font-semibold text-white shadow-card transition-colors hover:bg-brand-strong dark:text-[#07172c]"
                >
                  Manage subscription
                </a>
              ) : null}
            </>
          ) : (
            <>
              <MailWarning aria-hidden="true" className="size-9 text-unhealthy" />
              <h1 className="text-[17px] font-bold text-ink">Verification failed</h1>
              <p className="text-[13px] leading-relaxed text-muted">{message}</p>
              <Link to="/alerts#subscribe" className="mt-1 inline-flex items-center gap-1.5 text-[13px] font-semibold text-brand hover:underline">
                <ArrowLeft aria-hidden="true" className="size-3.5" />
                Back to subscribe
              </Link>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
