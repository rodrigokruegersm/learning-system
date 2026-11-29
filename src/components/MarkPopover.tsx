import { useState } from 'react'
import type { AiWhat, Color, Mark } from '../api.ts'
import { COLOR_NAME, COLORS } from './Dock.tsx'

export type Picked = { start: number; end: number; quote: string; mark: Mark | null; x: number; top: number; bottom: number }

/** What appears over selected text, or over a highlight that was clicked. */
export function MarkPopover({ at, onColor, onNote, onAsk, onRemember, onRemove, close }: {
  at: Picked
  onColor: (c: Color) => void
  onNote: (text: string) => void
  onAsk: (what: AiWhat) => void
  onRemember: () => void
  onRemove: () => void
  close: () => void
}) {
  const [note, setNote] = useState(false)
  const [text, setText] = useState(at.mark?.body ?? '')
  const above = at.top > 120

  return (
    <div className="pop" style={{ left: Math.min(Math.max(at.x, 220), 480), top: above ? at.top - 10 : at.bottom + 10, transform: `translate(-50%, ${above ? '-100%' : '0'})` }} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
      {!note && (
        <div className="pop-row">
          {COLORS.map((c) => (
            <button key={c} className={`swatch ${at.mark?.color === c ? 'on' : ''}`} style={{ background: `var(--i-${c})` }} onClick={() => onColor(c)} title={c === 'ink' ? 'Underline' : `${COLOR_NAME[c]} highlight`} aria-label={c === 'ink' ? 'Underline' : `${COLOR_NAME[c]} highlight`} />
          ))}
          <span className="dock-line" />
          <button className="dock-btn" onClick={onRemember}>Remember</button>
          <button className="dock-btn" onClick={() => setNote(true)}>{at.mark?.body ? 'Edit note' : 'Note'}</button>
          <button className="dock-btn" onClick={() => onAsk('answer')}>Ask AI</button>
          <button className="dock-btn" onClick={() => onAsk('picture')}>Illustrate</button>
          {at.mark && <button className="dock-btn danger" onClick={onRemove}>Remove</button>}
        </div>
      )}
      {note && (
        <form className="stack gap-8" style={{ width: 340, padding: 8 }} onSubmit={(e) => { e.preventDefault(); onNote(text) }}>
          <label className="field">
            <span>Your note</span>
            <textarea className="input" style={{ minHeight: 72, fontSize: 15, lineHeight: '22px' }} autoFocus value={text} placeholder="In your own words" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onNote(text) } if (e.key === 'Escape') close() }} />
          </label>
          <div className="row">
            <button className="btn primary" type="submit">Save note</button>
            <button className="btn quiet" type="button" onClick={() => setNote(false)}>Back</button>
          </div>
        </form>
      )}
    </div>
  )
}
