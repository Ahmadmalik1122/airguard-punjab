import { forwardRef, type InputHTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string
  className?: string
  hideLabel?: boolean
  suffix?: string
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, className, hideLabel, suffix, id, ...props },
  ref,
) {
  const inputId = id ?? `input-${label.replace(/\s+/g, '-').toLowerCase()}`
  return (
    <div className={cn('flex flex-col', className)}>
      <label
        htmlFor={inputId}
        className={cn('mb-1.5 text-[11.5px] font-semibold text-muted', hideLabel && 'sr-only')}
      >
        {label}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={inputId}
          type={props.type ?? 'number'}
          className={cn(
            'h-10 w-full rounded-xl border border-border bg-surface px-3.5 text-[13px] text-ink tnum shadow-sm',
            suffix && 'pr-14',
            'hover:border-border-strong focus-visible:outline-2',
          )}
          {...props}
        />
        {suffix ? (
          <span aria-hidden="true" className="absolute right-3 top-1/2 -translate-y-1/2 text-[11.5px] text-faint">
            {suffix}
          </span>
        ) : null}
      </div>
    </div>
  )
})
