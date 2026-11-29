import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, type CheckResult, type Proposal } from '../api.ts'
import { Problem, useTheme } from '../components/Layout.tsx'
import { CardEdit, KindTabs, Points } from '../components/Recall.tsx'
import { useLoad } from '../hooks.ts'

type Group = { start: number; end: number; passage: string; options: Proposal[]; at: number; keep: boolean }
const key = (s: { start: number; end: number }) => `${s.start}:${s.end}`

/** The end of a chapter: explain it with the book shut, then choose the few passages worth keeping. */
export function Finish() {
  const { id, ord } = useParams()
  return <FinishChapter key={`${id}:${ord}`} bookId={Number(id)} ord={Number(ord)} />
}

function FinishChapter({ bookId, ord }: { bookId: number; ord: number }) {
  useTheme()
  const draft = `finish-${bookId}-${ord}`
  const { data, error } = useLoad(() => api.finishInfo(bookId, ord), [bookId, ord])
  const [text, setText] = useState(() => sessionStorage.getItem(draft) ?? '')
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1)
  const [result, setResult] = useState<CheckResult | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  const [groups, setGroups] = useState<Group[]>([])
  const [added, setAdded] = useState<{ added: number; deck: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const here = `/library/${bookId}/read/${ord}`
  const write = (t: string) => { setText(t); sessionStorage.setItem(draft, t) }
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setProblem(null)
    try {
      await fn()
      scrollTo(0, 0)
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const missed = (result?.points ?? []).filter((p) => !p.met && p.passage && p.start !== undefined).map((p) => ({ start: p.start!, end: p.end!, quote: p.passage! }))
  const left = Math.max(0, (data?.cap ?? 5) - (data?.cards ?? 0))
  const toggle = (k: string) => setChosen((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]))
  const rows = [...missed.map((m) => ({ ...m, missed: true, cards: 0, image: null as number | null, note: '' })), ...(data?.kept ?? []).filter((k) => !missed.some((m) => key(m) === key(k))).map((k) => ({ start: k.start, end: k.end, quote: k.quote, missed: false, cards: k.cards, image: k.image, note: k.kind === 'highlight' ? k.body : '' }))]
  const update = (i: number, g: Partial<Group>) => setGroups((gs) => gs.map((x, j) => (j === i ? { ...x, ...g } : x)))
  const keeping = groups.filter((g) => g.keep && g.options[g.at])
  const done = async (cards: Proposal[]) => {
    if (cards.length) {
      const r = await api.recallAdd(result!.id, cards)
      setAdded({ added: r.added, deck: r.deck.name })
    } else await api.recallDone(result!.id)
    sessionStorage.removeItem(draft)
    setStep(5)
  }

  return (
    <div className="focus">
      <div className="focus-bar">
        <Link to={here}>{data?.title ?? ' '}</Link>
        <span>End of chapter</span>
      </div>
      <div className="learn-col">
        <Problem message={error} />
        {data && step === 1 && (
          <form className="stack gap-24" onSubmit={(e) => { e.preventDefault(); run(async () => { const r = await api.recallCheck({ bookId, ord, kind: 'chapter', text, id: result?.id }); setResult(r); setStep(2) }) }}>
            <div className="stack gap-8">
              <h1>What was this chapter about?</h1>
              <p className="muted">
                The book is shut. From memory: the main idea, why it holds, and {data.purpose === 'know' ? 'what you would tell someone about it' : 'what you would do differently because of it'}.
              </p>
            </div>
            <textarea className="input" style={{ minHeight: 240 }} autoFocus value={text} onChange={(e) => write(e.target.value)} aria-label="Your explanation of the chapter" />
            <div className="row gap-12">
              <button className="btn primary" type="submit" disabled={busy || text.trim().length < 15}>{busy ? 'Checking…' : 'Check it'}</button>
              <span className="small faint">{busy ? 'The tutor is comparing it with the whole chapter.' : 'Getting some of it wrong is how you find out what to reread.'}</span>
            </div>
          </form>
        )}
        {data && step === 2 && result && (
          <div className="stack gap-24">
            <Points result={result} passages />
            <div className="yours"><span className="label">You wrote</span><span style={{ whiteSpace: 'pre-wrap' }}>{text}</span></div>
            <div className="row">
              {result.verdict !== 'solid' && <button className="btn primary" onClick={() => setStep(1)}>Try again from memory</button>}
              <button className={`btn ${result.verdict === 'solid' ? 'primary' : 'secondary'}`} onClick={() => { setChosen(missed.map(key).slice(0, left)); setStep(3); scrollTo(0, 0) }}>Choose what to keep</button>
            </div>
          </div>
        )}
        {data && step === 3 && result && (
          <div className="stack gap-24">
            <div className="stack gap-8">
              <h1>What do you want to still know in a year?</h1>
              <p className="muted">{data.cards ? `This chapter has given you ${data.cards} ${data.cards === 1 ? 'card' : 'cards'} already. ` : ''}Three to five cards from a chapter is plenty.</p>
            </div>
            {rows.length === 0 && <p className="muted">You marked nothing here and missed nothing. You can finish without cards.</p>}
            <div className="stack">
              {rows.map((r) => (
                <label key={`${r.missed}${key(r)}`} className="choice">
                  <input type="checkbox" checked={chosen.includes(key(r))} onChange={() => toggle(key(r))} />
                  <div className="stack gap-8 grow">
                    {(r.missed || r.cards > 0 || r.image) && <span className="small faint">{[r.missed ? 'You missed this' : '', r.cards ? 'Already a card' : '', r.image ? 'Has an image' : ''].filter(Boolean).join('. ')}</span>}
                    <span className="saved-quote">{r.quote.length > 320 ? `${r.quote.slice(0, 320)}…` : r.quote}</span>
                    {r.note && <span className="small muted">{r.note}</span>}
                  </div>
                </label>
              ))}
            </div>
            {chosen.length > left && <p className="small muted">That would be {data.cards + chosen.length} cards from one chapter. Which ones would you miss?</p>}
            <div className="row">
              {chosen.length > 0 && <button className="btn primary" disabled={busy} onClick={() => run(async () => {
                const picks = rows.filter((r, i) => chosen.includes(key(r)) && rows.findIndex((x) => key(x) === key(r)) === i)
                const r = await api.recallPropose(result.id, picks.map(({ start, end }) => ({ start, end })))
                setGroups(r.groups.map((g) => ({ ...g, at: Math.max(0, data.purpose === 'know' ? 0 : g.options.findIndex((o) => o.kind === 'situation')), keep: g.options.length > 0 })))
                setStep(4)
              })}>{busy ? 'Writing the cards…' : chosen.length === 1 ? 'Make a card for it' : `Make cards for these ${chosen.length}`}</button>}
              <button className={`btn ${chosen.length ? 'quiet' : 'primary'}`} disabled={busy} onClick={() => run(() => done([]))}>Finish without cards</button>
            </div>
          </div>
        )}
        {step === 4 && (
          <div className="stack gap-32">
            <div className="stack gap-8">
              <h1>Your cards</h1>
              <p className="muted">Pick the kind for each, and change the words if you like.</p>
            </div>
            {groups.map((g, i) => (
              <section key={key(g)} className="stack gap-16 group">
                <blockquote className="cite">{g.passage}</blockquote>
                {g.options.length === 0 && <p className="muted">The tutor found no good card here.</p>}
                {g.keep && g.options.length > 0 && (
                  <>
                    <KindTabs options={g.options} at={g.at} pick={(at) => update(i, { at })} />
                    <CardEdit p={g.options[g.at]} onChange={(p) => update(i, { options: g.options.map((o, j) => (j === g.at ? p : o)) })} />
                  </>
                )}
                {g.options.length > 0 && <div><button className="link" onClick={() => update(i, { keep: !g.keep })}>{g.keep ? 'Leave this one out' : 'Put it back'}</button></div>}
              </section>
            ))}
            <div className="row">
              <button className="btn primary" disabled={busy || !keeping.length} onClick={() => run(() => done(keeping.map((g) => g.options[g.at])))}>{keeping.length === 1 ? 'Add 1 card' : `Add ${keeping.length} cards`}</button>
              <button className="btn quiet" disabled={busy} onClick={() => setStep(3)}>Back</button>
            </div>
          </div>
        )}
        {data && step === 5 && (
          <div className="stack gap-24">
            <div className="stack gap-8">
              <h1>Chapter done.</h1>
              <p className="muted">{added ? `${added.added} ${added.added === 1 ? 'card goes' : 'cards go'} into ${added.deck}. They come up in your reviews.` : 'No cards this time.'}</p>
            </div>
            <div className="row">
              {data.next !== null && <Link className="btn primary" to={`/library/${bookId}/read/${data.next}`}>Next chapter</Link>}
              <Link className={`btn ${data.next === null ? 'primary' : 'quiet'}`} to="/">Today</Link>
            </div>
          </div>
        )}
        <Problem message={problem} />
      </div>
    </div>
  )
}
