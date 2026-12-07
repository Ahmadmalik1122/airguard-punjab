import { describe, expect, it } from 'vitest'
import { dailyDigestEmail, unsubscribeConfirmEmail, type DailyDigestEntry } from './templates'

/**
 * Brevo rewrites anchors into click-tracking URLs, which strips our token from
 * the delivered markup. The footer must therefore also show the raw link as
 * plain, copyable text — but never for token-less links such as `?done=1`.
 */

const entry: DailyDigestEntry = {
  divisionId: 'multan',
  divisionName: 'Multan',
  aqi: 172,
  pm25: 94.2,
  observedAt: Date.UTC(2026, 10, 17, 1, 0, 0),
  previousAqi: 158,
  forecastPeakAqi: 188,
  forecastPeakAt: Date.UTC(2026, 10, 17, 9, 0, 0),
  primaryPollutant: 'pm2_5',
  dataSource: 'CAMS via Open-Meteo',
  weather: null,
}

const ctx = {
  appBaseUrl: 'https://airguard.test',
  fromName: 'AirGuard Punjab',
  unsubscribeUrl: 'https://airguard.test/unsubscribe?token=raw-token-value',
}

describe('template footer unsubscribe fallback', () => {
  it('renders the raw unsubscribe URL as copyable text alongside the anchor', () => {
    const { html, text } = dailyDigestEmail({
      subscriber: { fullName: 'Test Subscriber' },
      entries: [entry],
      dayLabel: '17 Nov 2026',
      ctx,
    })
    expect(html).toContain('href="https://airguard.test/unsubscribe?token=raw-token-value"')
    expect(html).toContain('copy this address into your browser')
    expect(html).toContain('>https://airguard.test/unsubscribe?token=raw-token-value<')
    expect(text).toContain('Unsubscribe: https://airguard.test/unsubscribe?token=raw-token-value')
  })

  it('does not print a token-less link as a copyable fallback', () => {
    const { html } = unsubscribeConfirmEmail({
      subscriber: { fullName: 'Test Subscriber', coverageLabel: 'Multan' },
      ctx: { ...ctx, unsubscribeUrl: 'https://airguard.test/unsubscribe?done=1' },
    })
    expect(html).toContain('href="https://airguard.test/unsubscribe?done=1"')
    expect(html).not.toContain('copy this address into your browser')
  })
})
