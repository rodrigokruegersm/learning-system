import { useState } from 'react'
import type { AiWhat } from '../api.ts'

export type Cite = { start: number; end: number; quote: string; what: AiWhat; replyTo?: number; earlier?: string }

const KINDS: { what: AiWhat; label: string; hint: string; go: string }[] = [
  { what: 'answer', label: 'Answer', hint: 'Ask anything about this passage. Leave it empty for a plain explanation.', go: 'Ask' },
  { what: 'picture', label: 'Image', hint: 'What do you see when you read this? Leave it empty and the AI finds the scene.', go: 'Make the image' },
  { what: 'diagram', label: 'Diagram', hint: 'How do you picture it: a loop, a ladder, two roads? Optional.', go: 'Draw the diagram' },
]

/** A quoted passage and a request about it. What comes back is kept beside the passage. */
export function Composer({ cite, pictures, onSend, close }: { cite: Cite; pictures: boolean; onSend: (what: AiWhat, ask: string) => void; close: () => void }) {
  const kinds = KINDS.filter((k) => k.what !== 'picture' || pictures)
  const [what, setWhat] = useState<AiWhat>(kinds.some((k) => k.what === cite.what) ? cite.what : 'answer')
  const [text, setText] = useState('')
  const k = kinds.find((x) => x.what === what)!
  const send = () => onSend(what, text)
  return (
    <form className="ask" onSubmit={(e) => { e.preventDefault(); send() }} aria-label="Ask AI about this passage">
      <blockquote className="cite">{cite.quote}</blockquote>
      {cite.earlier && <p className="small faint">Following on from: {cite.earlier}</p>}
      <textarea className="input" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={cite.replyTo ? 'What should change, or what do you want to know next?' : k.hint} aria-label="Your request" onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } if (e.key === 'Escape') close() }} />
      <div className="between">
        <div className="seg">
          {kinds.map((x) => <button key={x.what} type="button" className={what === x.what ? 'on' : ''} aria-pressed={what === x.what} onClick={() => setWhat(x.what)}>{x.label}</button>)}
        </div>
        <div className="row">
          <button className="btn quiet" type="button" onClick={close}>Cancel</button>
          <button className="btn primary" type="submit">{k.go}</button>
        </div>
      </div>
      {what === 'picture' && <p className="small faint">Claude describes a scene and your ChatGPT draws it. Only the description goes to ChatGPT, not the book.</p>}
    </form>
  )
}
