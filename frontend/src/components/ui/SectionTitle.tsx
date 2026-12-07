import type { ReactNode } from 'react'

/** Section heading used across pages (title + optional description + right-side action). */
export function SectionTitle({
  title,
  action,
  description,
}: {
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="font-display text-lg font-semibold leading-6 text-ink">{title}</h2>
        {description ? <p className="mt-0.5 text-sm text-muted">{description}</p> : null}
      </div>
      {action}
    </div>
  )
}
