import { Link } from 'react-router-dom'
import { Card, CardContent } from '@/components/ui/Card'

export function NotFoundPage() {
  return (
    <Card>
      <CardContent className="py-16 text-center">
        <p className="font-display text-5xl font-semibold text-faint">404</p>
        <h2 className="mt-3 font-display text-xl font-semibold">Page not found</h2>
        <p className="mt-1 text-sm text-muted">
          The page you requested does not exist in this build. Air quality data pages live in the sidebar.
        </p>
        <Link
          to="/"
          className="mt-5 inline-flex h-10 items-center rounded-md bg-brand px-4 text-sm font-medium text-white transition-colors hover:bg-brand-strong dark:text-bg"
        >
          Back to Overview
        </Link>
      </CardContent>
    </Card>
  )
}
