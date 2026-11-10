import { forwardRef, type SelectHTMLAttributes } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string
  options: { value: string; label: string }[]
  className?: string
  hideLabel?: boolean
}

/** Native select styled to match the system — accessible by default. */
export const SelectField = forwardRef<HTMLSelectElement, SelectFieldProps>(
  function SelectField({ label, options, className, hideLabel, id, ...props }, ref) {
    const selectId = id ?? `select-${label.replace(/\s+/g, '-').toLowerCase()}`
    return (
      <div className={cn('inline-flex min-w-0 flex-col', className)}>
        <label
          htmlFor={selectId}
          className={cn('mb-1.5 text-[11.5px] font-semibold text-muted', hideLabel && 'sr-only')}
        >
          {label}
        </label>
        <div className="relative min-w-0">
          <select
            ref={ref}
            id={selectId}
            className={cn(
              'h-10 w-full min-w-0 appearance-none rounded-xl border border-border bg-surface pl-3.5 pr-9 text-[13px] font-medium text-ink shadow-sm transition-colors',
              'hover:border-border-strong focus-visible:outline-2',
            )}
            {...props}
          >
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <ChevronDown
            aria-hidden="true"
            className="pointer-events-none absolute right-3 top-1/2 size-3.5 -translate-y-1/2 text-faint"
          />
        </div>
      </div>
    )
  },
)
