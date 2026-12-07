import type { Response } from 'express'

/**
 * Browser hardening headers (F-03).
 *
 * The CSP is deliberately explicit for this app:
 * - scripts: only the bundled same-origin module (no inline/eval).
 * - styles: Tailwind/Leaflet bundle plus inline `style` attributes used by
 *   Leaflet panes and the chart components.
 * - fonts: Google Fonts CSS + font files (declared in index.html).
 * - images: same-origin assets, data/blob icons, and OpenStreetMap tiles.
 * - connections: same-origin API and the Open-Meteo CAMS endpoint the SPA
 *   queries directly in the browser.
 * - framing: denied everywhere, which also blocks clickjacking.
 *
 * COEP (`require-corp`) is intentionally not enabled: it would block the
 * cross-origin Google Fonts and OSM tiles unless those third parties opt in.
 */

export interface SecurityHeaderOptions {
  production: boolean
}

export function contentSecurityPolicy(production: boolean): string {
  const directives = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https://tile.openstreetmap.org",
    "connect-src 'self' https://air-quality-api.open-meteo.com",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "frame-src 'none'",
  ]
  // Only meaningful on HTTPS responses; keeps localhost production checks sane.
  if (production) directives.push('upgrade-insecure-requests')
  return directives.join('; ')
}

/** Camera/mic/sensors are not used. Clipboard write is used by the admin UI. */
export const PERMISSIONS_POLICY = [
  'accelerometer=()',
  'camera=()',
  'clipboard-write=(self)',
  'geolocation=()',
  'gyroscope=()',
  'magnetometer=()',
  'microphone=()',
  'payment=()',
  'usb=()',
].join(', ')

// Sends only the site origin (never a path or query string) to cross-origin
// resources. OpenStreetMap requires this Referer on browser tile requests and
// may return a 403r "Access blocked" tile when it is absent.
export const REFERRER_POLICY = 'strict-origin-when-cross-origin'

export function applySecurityHeaders(res: Response, options: SecurityHeaderOptions): void {
  res.setHeader('Content-Security-Policy', contentSecurityPolicy(options.production))
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', REFERRER_POLICY)
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY)
  // Isolate the browsing context and prevent other origins embedding responses.
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('X-DNS-Prefetch-Control', 'off')
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none')
  res.setHeader('Origin-Agent-Cluster', '?1')
}
