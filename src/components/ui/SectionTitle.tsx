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
    <div className="flex flex-wrap items-end justify-between gap-2 px-1">
      <div>
        <h2 className="font-display text-[17px] font-bold tracking-tight">{title}</h2>
        {description ? <p className="mt-0.5 text-[12.5px] text-muted">{description}</p> : null}
      </div>
      {action}
    </div>
  )
}
