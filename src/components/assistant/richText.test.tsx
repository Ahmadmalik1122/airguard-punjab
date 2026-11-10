import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { RichText } from './richText'

describe('RichText', () => {
  it('renders bold values and bullet lists from assistant answers', () => {
    const html = renderToStaticMarkup(
      <RichText
        text={
          'Current air quality in Lahore:\n- **AQI:** 168 (Unhealthy)\n- **PM2.5:** 55 µg/m³\n\nData source: CAMS model output.'
        }
      />,
    )

    expect(html).toContain('<strong')
    expect(html).toContain('AQI:</strong> 168')
    expect(html).toContain('<ul')
    expect(html).toContain('<li')
    expect(html).toContain('Data source: CAMS model output.')
  })

  it('escapes raw HTML instead of rendering it', () => {
    const html = renderToStaticMarkup(<RichText text={'<script>alert(1)</script>'} />)

    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })

  it('renders inline code and headings as text', () => {
    const html = renderToStaticMarkup(
      <RichText text={'### Summary\nThe value is `168`.'} />,
    )

    expect(html).toContain('Summary')
    expect(html).toContain('<code')
    expect(html).not.toContain('###')
  })
})
