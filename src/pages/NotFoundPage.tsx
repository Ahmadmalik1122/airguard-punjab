import { Link } from 'react-router-dom'
import { Card, CardContent } from '@/components/ui/Card'

export function NotFoundPage() {
  return (
    <Card>
      <CardContent className="py-16 text-center">
        <p className="font-display text-5xl font-semibold text-faint">404</p>
        <h2 className="mt-3 font-display text-xl font-semibold">Page not found</h2>
        <p className="mt-1 text-[13px] text-muted">
          The page you requested does not exist in this build. Air quality data pages live in the sidebar.
        </p>
        <Link
          to="/"
          className="mt-5 inline-flex h-10 items-center rounded-xl bg-brand px-4 text-[13px] font-semibold text-white shadow-[0_10px_22px_-12px_rgba(23,101,232,0.85)] transition-colors hover:bg-brand-strong dark:text-[#07172c]"
        >
          Back to Overview
        </Link>
      </CardContent>
    </Card>
  )
}
