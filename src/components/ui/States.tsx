import { RefreshCw, SearchX, TriangleAlert, Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/utils'

export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div
      className={cn('rounded-2xl border border-border bg-surface shadow-card', className)}
      aria-hidden="true"
    >
      <div className="animate-pulse">
        <div className="flex items-center justify-between px-5 pt-4 pb-3">
          <div className="h-3.5 w-24 rounded bg-surface2" />
          <div className="h-3.5 w-16 rounded bg-surface2" />
        </div>
        <div className="px-5 pb-5 space-y-3">
          <div className="h-3 w-3/4 rounded bg-surface2" />
          <div className="h-3 w-1/2 rounded bg-surface2" />
          <div className="h-24 rounded-xl bg-surface2" />
        </div>
      </div>
    </div>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 aria-hidden="true" className={cn('size-4 animate-spin', className)} />
}

/** Centered, labelled loading block for panels. */
export function LoadingState({ label = 'Loading data…', className }: { label?: string; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 py-14', className)}>
      <Spinner className="size-5 text-brand" />
      <p className="text-[13px] text-muted">{label}</p>
    </div>
  )
}

interface EmptyStateProps {
  title: string
  description?: string
  icon?: ReactNode
  action?: ReactNode
  className?: string
}

export function EmptyState({ title, description, icon, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 py-12 text-center', className)}>
      <div className="flex size-11 items-center justify-center rounded-2xl bg-surface2 text-brand">
        {icon ?? <SearchX className="size-5" />}
      </div>
      <h4 className="font-display text-[14px] font-semibold">{title}</h4>
      {description ? <p className="max-w-sm text-[12.5px] leading-relaxed text-muted">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  )
}

interface ErrorStateProps {
  title?: string
  message?: string
  onRetry?: () => void
  className?: string
}

export function ErrorState({ title, message, onRetry, className }: ErrorStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-3 py-12 text-center', className)}>
      <div className="flex size-11 items-center justify-center rounded-2xl border border-[color-mix(in_srgb,var(--ag-moderate)_30%,transparent)] bg-[color-mix(in_srgb,var(--ag-moderate)_10%,transparent)] text-moderate">
        <TriangleAlert className="size-5" aria-hidden="true" />
      </div>
      <div>
        <h4 className="font-display text-[14px] font-semibold">{title ?? 'Something went wrong'}</h4>
        <p className="mt-1 max-w-sm text-[12.5px] leading-relaxed text-muted">
          {message ?? 'The air-quality data could not be loaded. This is usually temporary — please retry.'}
        </p>
      </div>
      {onRetry ? (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          <RefreshCw className="size-3.5" aria-hidden="true" />
          Try again
        </Button>
      ) : null}
    </div>
  )
}
