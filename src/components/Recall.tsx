import { useEffect, useRef, useState } from 'react'
import { api, type CardKind, type CheckResult, type Point, type Proposal } from '../api.ts'
import { Problem } from './Layout.tsx'

export const KIND: Record<CardKind, { label: string; text: string }> = {
  idea: { label: 'Idea', text: 'A question that makes you rebuild it' },
  situation: { label: 'Situation', text: 'A moment where it decides what you do' },
  exact: { label: 'Exact words', text: 'A line you want to be able to quote' },
  image: { label: 'Image', text: 'Your picture, and you explain what it stands for' },
}
const HEADLINE = { solid: 'You have it.', partly: 'Part of it is missing.', not_yet: 'Not yet.' }

/** How an explanation compared with the text. What was missed is pointed at, never spelled out. */
export function Points({ result, passages }: { result: CheckResult; passages?: boolean }) {
  const [open, setOpen] = useState<number | null>(null)
  return (
    <div className="stack gap-16">
      <h2>{HEADLINE[result.verdict]}</h2>
      <div className="stack">
        {result.points.map((p: Point, i) => (
          <div key={i} className="point">
            <span className={`tag state-${p.met ? 'green' : 'amber'}`}>{p.met ? 'Got it' : 'Missing'}</span>
            <div className="stack gap-8 grow">
              <span>{p.met ? p.point : p.hint}</span>
              {!p.met && passages && p.passage && (
                <>
                  <div><button className="link" onClick={() => setOpen(open === i ? null : i)}>{open === i ? 'Hide the passage' : 'Read that part again'}</button></div>
                  {open === i && <blockquote className="cite full">{p.passage}</blockquote>}
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** One card the reader can still change before it goes into their reviews. */
export function CardEdit({ p, onChange }: { p: Proposal; onChange: (p: Proposal) => void }) {
  const cloze = p.kind === 'exact'
  return (
    <div className="stack gap-12">
      {p.kind === 'image' && p.markId && <img className="card-img" src={`/api/marks/${p.markId}/image`} alt="" />}
      <label className="field">
        <span>{cloze ? 'The line. Words inside {{c1::…}} are hidden' : p.kind === 'situation' ? 'The situation' : 'Front'}</span>
        <textarea className="input" value={p.front} onChange={(e) => onChange({ ...p, front: e.target.value })} />
      </label>
      {!cloze && (
        <label className="field">
          <span>{p.kind === 'situation' ? 'What you do, and why' : 'Back'}</span>
          <textarea className="input" value={p.back} onChange={(e) => onChange({ ...p, back: e.target.value })} />
        </label>
      )}
    </div>
  )
}

export function KindTabs({ options, at, pick }: { options: Proposal[]; at: number; pick: (i: number) => void }) {
  return (
    <div className="stack gap-8">
      <div className="seg">
        {options.map((o, i) => <button key={i} type="button" className={i === at ? 'on' : ''} aria-pressed={i === at} onClick={() => pick(i)}>{KIND[o.kind].label}</button>)}
      </div>
      {options[at] && <span className="small faint">{KIND[options[at].kind].text}</span>}
    </div>
  )
}

export type Passage = { bookId: number; ord: number; start: number; end: number; quote: string }

/** Remember one passage: explain it with the text out of sight, see what is missing, then choose a card. */
export function Remember({ at, pictures, close, changed }: { at: Passage; pictures: boolean; close: () => void; changed: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [text, setText] = useState('')
  const [look, setLook] = useState(false)
  const [step, setStep] = useState<'write' | 'check' | 'card' | 'done'>('write')
  const [result, setResult] = useState<CheckResult | null>(null)
  const [options, setOptions] = useState<Proposal[]>([])
  const [pick, setPick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [drawing, setDrawing] = useState<'no' | 'yes' | 'failed'>('no')
  const [problem, setProblem] = useState<string | null>(null)
  const [added, setAdded] = useState<{ cards: number; cap: number; deck: string; n: number } | null>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setProblem(null)
    try {
      await fn()
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const check = () => run(async () => {
    const r = await api.recallCheck({ bookId: at.bookId, ord: at.ord, kind: 'passage', start: at.start, end: at.end, text, id: result?.id })
    setResult(r)
    setOptions(r.proposals)
    setPick(0)
    setStep('check')
  })
  const add = (more: boolean) => run(async () => {
    const r = await api.recallAdd(result!.id, [options[pick]])
    changed()
    setAdded({ cards: r.cards, cap: r.cap, deck: r.deck.name, n: (added?.n ?? 0) + 1 })
    const rest = options.filter((_, i) => i !== pick)
    setOptions(rest)
    setPick(0)
    setStep(more && rest.length ? 'card' : 'done')
  })
  // The reader's own explanation becomes the brief, so the picture is of what they understood.
  const draw = async () => {
    setDrawing('yes')
    try {
      const { id } = await api.askAi({ bookId: at.bookId, ord: at.ord, what: 'picture', start: at.start, end: at.end, ask: text })
      changed()
      for (let i = 0; i < 200 && alive.current; i++) {
        await new Promise((r) => setTimeout(r, 2000))
        const m = (await api.marks(at.bookId, at.ord)).marks.find((x) => x.id === id)
        if (!m || m.status === 'failed') throw new Error(m?.error || 'The image was removed.')
        if (m.status !== 'ready') continue
        changed()
        setDrawing('no')
        const back = result?.proposals.find((p) => p.kind === 'idea')?.back ?? ''
        setOptions((o) => [...o, { kind: 'image', front: 'What idea does this picture stand for, and why does it hold?', back, markId: id, start: at.start, end: at.end, passage: at.quote }])
        return
      }
    } catch (e) {
      setDrawing('failed')
      setProblem((e as Error).message)
    }
  }
  const total = added?.cards ?? result?.cards ?? 0
  const cap = result?.cap ?? 5
  const set = (p: Proposal) => setOptions((o) => o.map((x, i) => (i === pick ? p : x)))

  return (
    <dialog ref={ref} className="viewer recall" onClose={close} onCancel={(e) => { if (busy || (text.trim() && step !== 'done')) e.preventDefault() }} aria-label="Remember this passage">
      {step === 'write' && (
        <form className="stack gap-16" onSubmit={(e) => { e.preventDefault(); check() }}>
          {look ? (
            <>
              <span className="label">The passage</span>
              <blockquote className="cite full">{at.quote}</blockquote>
              <div className="row"><button type="button" className="btn primary" autoFocus onClick={() => setLook(false)}>Hide it and write</button></div>
            </>
          ) : (
            <>
              <div className="stack gap-4">
                <h2>What does it say, and why does it hold?</h2>
                <p className="muted">The passage is hidden. Write it from memory, as if to a friend. Rough is fine.</p>
              </div>
              <textarea className="input" style={{ minHeight: 160 }} autoFocus value={text} onChange={(e) => setText(e.target.value)} aria-label="Your explanation" onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim().length >= 15) { e.preventDefault(); check() } }} />
              <div className="between">
                <div className="row">
                  <button className="btn primary" type="submit" disabled={busy || text.trim().length < 15}>{busy ? 'Checking…' : 'Check it'}</button>
                  <button className="btn quiet" type="button" disabled={busy} onClick={() => setLook(true)}>Look again</button>
                </div>
                <button className="btn quiet" type="button" disabled={busy} onClick={close}>Cancel</button>
              </div>
            </>
          )}
        </form>
      )}
      {step === 'check' && result && (
        <div className="stack gap-24">
          <Points result={result} />
          <div className="yours"><span className="label">You wrote</span><span style={{ whiteSpace: 'pre-wrap' }}>{text}</span></div>
          <div className="between">
            <div className="row">
              {result.verdict !== 'solid' && <button className="btn primary" onClick={() => { setLook(true); setStep('write') }}>Read it again and rewrite</button>}
              <button className={`btn ${result.verdict === 'solid' ? 'primary' : 'secondary'}`} onClick={() => setStep('card')}>Choose a card</button>
            </div>
            <button className="btn quiet" onClick={close}>Close</button>
          </div>
        </div>
      )}
      {step === 'card' && (
        <div className="stack gap-16">
          <div className="stack gap-4">
            <h2>Which card?</h2>
            <p className="muted">One is usually enough. Change the words if you like.</p>
          </div>
          {options.length > 0 && <KindTabs options={options} at={pick} pick={setPick} />}
          {options[pick] && <CardEdit p={options[pick]} onChange={set} />}
          {options.length === 0 && <p className="muted">There is no card to offer for this passage. Go back and say more, or add one by hand.</p>}
          {pictures && !options.some((o) => o.kind === 'image') && (
            <div className="row small">
              {drawing === 'yes' ? <span className="faint">Making an image from your explanation. About a minute.</span> : <button className="link" onClick={draw}>Make an image card from my explanation</button>}
            </div>
          )}
          {total >= cap && <p className="small muted">This chapter already gave you {total} cards. Add this one only if you would miss it.</p>}
          <div className="between">
            <div className="row">
              <button className="btn primary" disabled={busy || !options[pick]} onClick={() => add(false)}>{total >= cap ? 'Add it anyway' : 'Add to my reviews'}</button>
              <button className="btn quiet" disabled={busy} onClick={() => setStep('check')}>Back</button>
            </div>
            <button className="btn quiet" disabled={busy} onClick={close}>No card</button>
          </div>
        </div>
      )}
      {step === 'done' && added && (
        <div className="stack gap-16">
          <h2>{added.n === 1 ? 'It is in your reviews.' : `${added.n} cards are in your reviews.`}</h2>
          <p className="muted">Deck: {added.deck}. This chapter has given you {added.cards} {added.cards === 1 ? 'card' : 'cards'}.</p>
          <div className="row">
            <button className="btn primary" autoFocus onClick={close}>Keep reading</button>
            {options.length > 0 && <button className="btn quiet" onClick={() => setStep('card')}>Add another kind</button>}
          </div>
        </div>
      )}
      <Problem message={problem} />
    </dialog>
  )
}
