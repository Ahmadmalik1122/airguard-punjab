import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/utils'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
type Size = 'sm' | 'md' | 'icon'

const variants: Record<Variant, string> = {
  primary:
    'bg-brand text-white dark:text-[#07172c] hover:bg-brand-strong font-semibold shadow-[0_10px_22px_-12px_rgba(23,101,232,0.85)]',
  secondary:
    'bg-surface text-ink border border-border hover:border-border-strong hover:bg-surface2/70 font-medium',
  ghost: 'text-muted hover:text-ink hover:bg-surface2',
  danger: 'bg-unhealthy text-white hover:brightness-95 font-semibold',
}

const sizes: Record<Size, string> = {
  sm: 'h-8 px-3 text-[12.5px] gap-1.5 rounded-lg',
  md: 'h-10 px-4 text-[13px] gap-2 rounded-xl',
  icon: 'h-10 w-10 rounded-xl justify-center',
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  children?: ReactNode
}

export function Button({ variant = 'secondary', size = 'md', className, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex items-center justify-center transition-all duration-200 select-none disabled:opacity-50 disabled:pointer-events-none active:scale-[0.985]',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  )
}
