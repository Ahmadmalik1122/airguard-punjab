import { Fragment, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Small, safe formatter for assistant answers.
 *
 * Gemini is asked for short paragraphs, "-" bullet points and **bold** values.
 * Instead of rendering model output as raw HTML (XSS risk), the text is parsed
 * into React nodes: `**bold**` becomes <strong>, `code` becomes <code>, and
 * bullet runs become <ul>. Everything else is rendered as plain text, so any
 * HTML in a model response is shown literally.
 */

function renderInline(text: string, keyBase: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter((part) => part.length > 0)
  return parts.map((part, index) => {
    const key = `${keyBase}-${index}`
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={key} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={key} className="rounded bg-surface px-1 py-0.5 text-[12px] tnum">
          {part.slice(1, -1)}
        </code>
      )
    }
    return <Fragment key={key}>{part}</Fragment>
  })
}

const BULLET = /^[-*•]\s+/
const NUMBERED = /^\d+[.)]\s+/
const HEADING = /^#{1,4}\s+/
const RULE = /^[-—–]{3,}$/

export function RichText({ text, className }: { text: string; className?: string }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let bullets: string[] = []
  let paragraph: string[] = []

  const flushParagraph = () => {
    if (paragraph.length === 0) return
    const key = `p-${blocks.length}`
    blocks.push(
      <p key={key} className="leading-relaxed">
        {renderInline(paragraph.join(' '), key)}
      </p>,
    )
    paragraph = []
  }

  const flushBullets = () => {
    if (bullets.length === 0) return
    const key = `ul-${blocks.length}`
    blocks.push(
      <ul key={key} className="my-1 space-y-1 pl-4">
        {bullets.map((item, index) => (
          <li key={`${key}-${index}`} className="list-disc leading-relaxed marker:text-faint">
            {renderInline(item, `${key}-${index}`)}
          </li>
        ))}
      </ul>,
    )
    bullets = []
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (line === '') {
      flushParagraph()
      flushBullets()
      continue
    }
    if (RULE.test(line)) {
      flushParagraph()
      flushBullets()
      blocks.push(<hr key={`hr-${blocks.length}`} className="my-2 border-border" />)
      continue
    }
    if (HEADING.test(line)) {
      flushParagraph()
      flushBullets()
      const key = `h-${blocks.length}`
      blocks.push(
        <p key={key} className="mt-1 font-semibold leading-snug text-ink">
          {renderInline(line.replace(HEADING, ''), key)}
        </p>,
      )
      continue
    }
    if (BULLET.test(line)) {
      flushParagraph()
      bullets.push(line.replace(BULLET, ''))
      continue
    }
    if (NUMBERED.test(line)) {
      flushParagraph()
      bullets.push(line)
      continue
    }
    flushBullets()
    paragraph.push(line)
  }

  flushParagraph()
  flushBullets()

  return <div className={cn('space-y-2 text-[13px] text-ink', className)}>{blocks}</div>
}
