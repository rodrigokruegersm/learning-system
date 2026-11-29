import DOMPurify from 'dompurify'
import { useEffect, useRef } from 'react'

// Links inside a card open in a new tab, so a click never throws away the review in progress.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank')
    node.setAttribute('rel', 'noopener noreferrer')
  }
})

const clean = (html: string) => DOMPurify.sanitize(html, { ADD_TAGS: ['audio'], ADD_ATTR: ['controls', 'src'], FORBID_TAGS: ['script', 'iframe', 'form'] })

const BASE = `
  :host { display: block; }
  .card { font-family: inherit; font-size: 20px; line-height: 1.5; text-align: center; padding: 16px; border-radius: 8px; overflow-wrap: anywhere; }
  img { max-width: 100%; height: auto; }
  audio { max-width: 100%; margin-top: 8px; }
  .cloze { font-weight: bold; color: #1f5fd0; }
`

/**
 * Shows one side of a card. Cards made here use the app's own type. Cards imported from Anki
 * carry their note type's styling, which is kept inside a shadow root so it cannot leak out.
 */
export function CardView({ html, css, className = '' }: { html: string; css?: string | null; className?: string }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (css == null || !host.current) return
    const root = host.current.shadowRoot ?? host.current.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = BASE + css
    const body = document.createElement('div')
    body.className = 'card card1'
    body.innerHTML = clean(html)
    root.replaceChildren(style, body)
  }, [html, css])
  if (css != null) return <div ref={host} className={className} />
  return <div className={`card-text ${className}`} dangerouslySetInnerHTML={{ __html: clean(html) }} />
}
