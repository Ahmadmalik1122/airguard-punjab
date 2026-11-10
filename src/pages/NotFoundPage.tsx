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
          className="mt-5 inline-flex rounded-lg bg-brand px-4 py-2 text-[13px] font-medium text-white hover:bg-brand-strong"
        >
          Back to Overview
        </Link>
      </CardContent>
    </Card>
  )
}
