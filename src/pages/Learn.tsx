import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, type Idea, type ProposedCard } from '../api.ts'
import { Problem, useTheme } from '../components/Layout.tsx'

const VERDICT = { solid: 'Solid. You have it.', partly: 'Partly there.', not_yet: 'Not yet.' }
const KIND = { basic: 'Question', cloze: 'Fill in', case: 'Case' }

function clozeFront(text: string) {
  return text.replace(/\{\{c\d+::([\s\S]*?)(?:::[\s\S]*?)?\}\}/g, '[...]')
}
function clozeAnswer(text: string) {
  return [...text.matchAll(/\{\{c\d+::([\s\S]*?)(?:::[\s\S]*?)?\}\}/g)].map((m) => m[1]).join(', ')
}

export function Learn() {
  useTheme()
  const deckId = Number(useParams().deckId)
  const nav = useNavigate()
  const [params] = useSearchParams()
  const ideaId = Number(params.get('idea')) || null
  const back = params.get('back') ?? `/decks/${deckId}`
  const [idea, setIdea] = useState<Idea | null>(null)
  const [deckName, setDeckName] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>('Finding the next idea in your books…')
  const [guess, setGuess] = useState('')
  const [closed, setClosed] = useState(false)
  const [text, setText] = useState('')
  const [limits, setLimits] = useState('')
  const [cards, setCards] = useState<(ProposedCard & { on: boolean; editing: boolean })[]>([])
  const [done, setDone] = useState<number | null>(null)
  const started = useRef(false)

  const take = (i: Idea) => {
    setIdea(i)
    setText(i.explanation ?? '')
    setLimits(i.limits ?? '')
    setCards((i.feedback?.cards ?? []).map((c) => ({ ...c, on: true, editing: false })))
  }

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label)
    setProblem(null)
    try {
      await fn()
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const start = () =>
    run('Finding the next idea in your books…', async () => {
      const i = ideaId ? await api.idea(ideaId) : await api.learnNext(deckId)
      take(i)
      setClosed(!!i.explanation)
    })

  useEffect(() => {
    if (started.current) return
    started.current = true
    api.deck(deckId).then((d) => setDeckName(d.deck.fullName), () => undefined)
    start()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deckId])

  const stage = !idea ? 0 : idea.guess === null ? 1 : closed ? 3 : 2
  const chosen = cards.filter((c) => c.on && c.front.trim())
  const finish = (list: ProposedCard[], then?: () => void) =>
    run('Adding your cards…', async () => {
      const res = await api.finishIdea(idea!.id, list.map(({ type, front, back }) => ({ type, front, back })))
      then ? then() : setDone(res.added)
    })
  const setCard = (i: number, patch: Partial<(typeof cards)[number]>) => setCards((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)))

  return (
    <div className="focus">
      <div className="focus-bar">
        <Link to={back}>{deckName || idea?.deckName || ' '}</Link>
        {stage > 0 && done === null && <span>New idea  ·  {stage} of 3</span>}
      </div>

      {stage === 0 && (
        <div className="learn-col">
          {busy && <p className="muted">{busy}</p>}
          <Problem message={problem} />
          {problem && (
            <div className="row">
              <button className="btn secondary" onClick={start}>Try again</button>
              <Link className="btn quiet" to={`/decks/${deckId}`}>Back to the deck</Link>
            </div>
          )}
        </div>
      )}

      {done !== null && idea && (
        <div className="learn-col">
          <h1>{done ? `${done} ${done === 1 ? 'card' : 'cards'} added.` : 'Idea closed.'}</h1>
          <p className="muted">{done ? `They are in ${idea.deckName} as new cards, so review will bring them back at the right moments.` : 'No cards were added for it.'}</p>
          <div className="row">
            <Link className="btn primary" to={back}>Done</Link>
            {done > 0 && <button className="btn secondary" onClick={() => nav(`/study/${deckId}`)}>Review now</button>}
          </div>
        </div>
      )}

      {stage === 1 && idea && (
        <div className="learn-col">
          <span className="label">Before you read</span>
          <p className="question">{idea.question}</p>
          <textarea className="input" style={{ minHeight: 120 }} autoFocus placeholder="Your guess" value={guess} onChange={(e) => setGuess(e.target.value)} aria-label="Your guess" />
          <div className="row gap-12">
            <button className="btn primary" disabled={!guess.trim() || !!busy} onClick={() => run('Locking in…', async () => take(await api.guess(idea.id, guess)))}>
              {busy ?? 'Lock in my guess'}
            </button>
            <span className="small faint">A wrong guess helps. It shows you what to look for.</span>
          </div>
          <Problem message={problem} />
        </div>
      )}

      {stage === 2 && idea && (
        <div className="learn-cols">
          <div className="stack gap-24">
            <span className="label">{idea.source.book}  ·  {idea.source.section}</span>
            <div className="passage">{idea.passage}</div>
            <div className="row">
              <button className="btn primary" onClick={() => setClosed(true)}>Close the book</button>
              {idea.source.bookId !== null && (
                <Link className="btn quiet" to={`/library/${idea.source.bookId}/read/${idea.source.sectionOrd}?back=${encodeURIComponent(`/learn/${deckId}${ideaId ? `?idea=${ideaId}&back=${encodeURIComponent(back)}` : ''}`)}`}>
                  Read the whole chapter
                </Link>
              )}
              <button className="btn quiet" disabled={!!busy} onClick={() => run('Skipping…', async () => { await api.skipIdea(idea.id); nav(back) })}>
                I already know this
              </button>
            </div>
            <Problem message={problem} />
          </div>
          <div className="stack gap-16">
            <div className="stack gap-4">
              <span className="label">Your guess</span>
              <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>{idea.guess}</p>
            </div>
            {idea.gap && (
              <>
                <hr className="rule" />
                <div className="stack gap-4">
                  <span className="label">Where you and the author part ways</span>
                  <p>{idea.gap}</p>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {stage === 3 && idea && done === null && (
        <div className="learn-col">
          <h1>Book closed. Say it in your own words.</h1>
          <label className="field">
            <span>The idea</span>
            <textarea className="input" autoFocus value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <label className="field">
            <span>When it does not hold</span>
            <textarea className="input" style={{ minHeight: 48 }} value={limits} onChange={(e) => setLimits(e.target.value)} />
          </label>
          <div className="row gap-12">
            <button className={`btn ${idea.feedback ? 'secondary' : 'primary'}`} disabled={text.trim().length < 15 || !!busy} onClick={() => run('The tutor is reading your explanation…', async () => take(await api.explain(idea.id, text, limits)))}>
              {idea.feedback ? 'Check again' : 'Check my explanation'}
            </button>
            <button className="btn quiet" onClick={() => setClosed(false)}>Open the book again</button>
            {busy && <span className="small faint">{busy}</span>}
          </div>
          <Problem message={problem} />

          {idea.feedback && (
            <>
              <div className="stack gap-12">
                <h2>{VERDICT[idea.feedback.verdict]}</h2>
                <div className="stack">
                  {idea.feedback.criteria.map((c, i) => (
                    <div key={i} className="kv">
                      <span className={c.met ? 'c-due' : 'c-learn'} style={{ width: 72 }}>{c.met ? 'There' : 'Missing'}</span>
                      <span className="stack gap-4">
                        <span>{c.criterion}</span>
                        {!c.met && c.note && <span className="muted">{c.note}</span>}
                      </span>
                    </div>
                  ))}
                </div>
                {limits.trim() && idea.feedback.limits_note && (
                  <p className="muted"><span className="strong">Where it stops holding.</span> {idea.feedback.limits_note}</p>
                )}
                <p className="small faint">The tutor does not rewrite your explanation. Fix it yourself and check again, or move on.</p>
              </div>

              <div className="stack">
                <div className="between" style={{ paddingBottom: 10 }}>
                  <h2>Cards for this idea</h2>
                  <span className="small faint">The tutor proposes three at most. You choose.</span>
                </div>
                {cards.length === 0 && <p className="muted">The tutor proposed no cards. Write your own.</p>}
                {cards.map((c, i) => (
                  <div key={i} className="choice" style={{ cursor: 'default' }}>
                    <input type="checkbox" checked={c.on} onChange={() => setCard(i, { on: !c.on })} aria-label={`Keep card ${i + 1}`} />
                    {c.editing ? (
                      <div className="stack gap-8 grow">
                        <textarea className="input" value={c.front} onChange={(e) => setCard(i, { front: e.target.value })} aria-label="Front" />
                        <textarea className="input" style={{ minHeight: 48 }} value={c.back} onChange={(e) => setCard(i, { back: e.target.value })} aria-label="Back" />
                        <div><button className="btn quiet" onClick={() => setCard(i, { editing: false })}>Done editing</button></div>
                      </div>
                    ) : (
                      <div className="stack gap-4 grow">
                        <span><span className="faint">{KIND[c.type]}: </span>{c.type === 'cloze' ? clozeFront(c.front) : c.front}</span>
                        <span className="muted">{c.type === 'cloze' ? clozeAnswer(c.front) : c.back}</span>
                      </div>
                    )}
                    {!c.editing && <button className="btn quiet" onClick={() => setCard(i, { editing: true })}>Edit</button>}
                  </div>
                ))}
              </div>
              <div className="row">
                <button className="btn primary" disabled={!!busy} onClick={() => finish(chosen)}>
                  {chosen.length ? `Add ${chosen.length} ${chosen.length === 1 ? 'card' : 'cards'}` : 'Finish without cards'}
                </button>
                <button className="btn quiet" disabled={!!busy} onClick={() => finish(chosen, () => nav(`/add?deck=${deckId}`))}>
                  Write my own
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
