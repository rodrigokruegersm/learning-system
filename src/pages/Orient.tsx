import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, type Orientation, type OrientRow } from '../api.ts'
import { Layout, Problem, useTheme } from '../components/Layout.tsx'
import { useLoad } from '../hooks.ts'

type Set = (o: Orientation) => void
type Run = (label: string, fn: () => Promise<void>) => Promise<void>

/** One address per book: finds or makes its deck, then goes to wherever the learner left off. */
export function StartBook() {
  const bookId = Number(useParams().bookId)
  const goals = useSearchParams()[0].has('goals') ? '?goals=1' : ''
  const nav = useNavigate()
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    api.openBook(bookId).then(
      ({ deckId }) => nav(`/orient/${deckId}/${bookId}${goals}`, { replace: true }),
      (e: Error) => setProblem(e.message),
    )
  }, [bookId, goals, nav])
  return <Layout width="w-720"><Problem message={problem} /></Layout>
}

export function Orient() {
  const deckId = Number(useParams().deckId)
  const bookId = Number(useParams().bookId)
  const { data, error, setData, reload } = useLoad(() => api.orientFor(deckId, bookId), [deckId, bookId])
  const book = useLoad(() => api.book(bookId), [bookId])
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const run: Run = async (label, fn) => {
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
  const set: Set = (orientation) => setData({ orientation })
  const o = data?.orientation ?? null
  const [params, setParams] = useSearchParams()
  const goals = params.has('goals')
  const closeGoals = () => setParams({}, { replace: true })

  if (o?.step === 'done' && !goals) return <Grid o={o} set={set} run={run} busy={busy} problem={problem} reload={reload} />
  return (
    <Focus title={book.data?.title ?? ''} back={`/decks/${deckId}`} step={!o || goals ? 1 : o.step === 'cases' ? 2 : o.step === 'map' ? 3 : 4}>
      <Problem message={error} />
      {data && (!o || goals) && <Begin deckId={deckId} bookId={bookId} old={o} set={(x) => { sessionStorage.removeItem(`cases-${x.id}`); set(x); closeGoals() }} keep={closeGoals} run={run} busy={busy} />}
      {!goals && o?.step === 'cases' && <Cases key={o.id} o={o} set={set} run={run} busy={busy} />}
      {!goals && o?.step === 'map' && <BookMap o={o} set={set} run={run} busy={busy} />}
      {!goals && o?.step === 'surprise' && <Surprise o={o} set={set} run={run} busy={busy} />}
      {o && !goals && (
        <div style={{ marginLeft: -10 }}>
          <button className="btn quiet" onClick={() => setParams({ goals: '1' })}>Change my goals</button>
        </div>
      )}
      <Problem message={problem} />
    </Focus>
  )
}

function Focus({ title, back, step, children }: { title: string; back: string; step: number; children: React.ReactNode }) {
  useTheme()
  return (
    <div className="focus">
      <div className="focus-bar">
        <Link to={back}>{title || ' '}</Link>
        <span>Starting a book  ·  {step} of 4</span>
      </div>
      <div className="learn-col">{children}</div>
    </div>
  )
}

function Begin({ deckId, bookId, old, set, keep, run, busy }: { deckId: number; bookId: number; old: Orientation | null; set: Set; keep: () => void; run: Run; busy: string | null }) {
  const [purpose, setPurpose] = useState<'apply' | 'change' | 'know' | null>(old?.purpose ?? null)
  const [anchor, setAnchor] = useState(old?.anchor ?? '')
  const [audience, setAudience] = useState(old?.audience ?? '')
  const [due, setDue] = useState(old?.due ?? '')
  const [baseline, setBaseline] = useState(old?.baseline ?? '')
  const [questions, setQuestions] = useState(() => (old?.purpose === 'know' ? old.rows.map((r) => r.label).slice(0, 7) : ['', '', '']))
  // The goal carries over to another purpose; the answers that only fit the old one do not.
  const choose = (p: 'apply' | 'change' | 'know') => {
    setPurpose(p)
    setAudience(p === old?.purpose ? old.audience : '')
    setBaseline(p === old?.purpose ? old.baseline : '')
    setDue(p === old?.purpose ? old.due : '')
  }
  const ready = purpose === 'apply' ? anchor.trim().length >= 8 : purpose === 'change' ? anchor.trim().length >= 8 && baseline.trim().length >= 40 : questions.filter((q) => q.trim()).length >= 2

  return (
    <>
      <h1>What is this book for?</h1>
      {old && <p className="muted">Continuing here makes new questions and removes your answers and grid for this book. Cards you already made stay.</p>}
      <div className="stack">
        <label className="choice">
          <input type="radio" name="purpose" checked={purpose === 'apply'} onChange={() => choose('apply')} />
          <div className="stack gap-4">
            <span className="strong">To use at work</span>
            <span className="muted">You have something to make or decide, and the book should change how you do it.</span>
          </div>
        </label>
        <label className="choice">
          <input type="radio" name="purpose" checked={purpose === 'change'} onChange={() => choose('change')} />
          <div className="stack gap-4">
            <span className="strong">To change something in myself</span>
            <span className="muted">How you think, decide or act. Habits, confidence, focus, health, relationships.</span>
          </div>
        </label>
        <label className="choice">
          <input type="radio" name="purpose" checked={purpose === 'know'} onChange={() => choose('know')} />
          <div className="stack gap-4">
            <span className="strong">To know</span>
            <span className="muted">You want to understand the subject and be able to explain it. A life, a period, a science, an argument.</span>
          </div>
        </label>
      </div>

      {purpose === 'apply' && (
        <>
          <label className="field">
            <span>What do you have to make or decide?</span>
            <input className="input" autoFocus={!old} value={anchor} onChange={(e) => setAnchor(e.target.value)} placeholder="One piece of work or one decision" />
          </label>
          <div className="row gap-16" style={{ alignItems: 'flex-start' }}>
            <label className="field grow">
              <span>For whom?</span>
              <input className="input" value={audience} onChange={(e) => setAudience(e.target.value)} placeholder="Who it is for" />
            </label>
            <label className="field" style={{ width: 200 }}>
              <span>By when?</span>
              <input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span>The current version, if there is one</span>
            <textarea className="input" style={{ minHeight: 96 }} value={baseline} onChange={(e) => setBaseline(e.target.value)} placeholder="Paste it here. It is kept so you can compare later." />
          </label>
          <p className="small faint">Nothing to make or decide right now? Choose one of the other two above.</p>
        </>
      )}

      {purpose === 'change' && (
        <>
          <label className="field">
            <span>What do you want to change?</span>
            <input className="input" autoFocus={!old} value={anchor} onChange={(e) => setAnchor(e.target.value)} placeholder="Stop talking myself out of bigger goals" />
          </label>
          <label className="field">
            <span>One recent moment when this got in your way. What happened, and what did you do?</span>
            <textarea className="input" style={{ minHeight: 120 }} value={baseline} onChange={(e) => setBaseline(e.target.value)} placeholder="Last week I had the chance to … and I …" />
          </label>
          <label className="field">
            <span>If the book worked, what would you be doing differently in a month?</span>
            <input className="input" value={audience} onChange={(e) => setAudience(e.target.value)} placeholder="Optional" />
          </label>
          <p className="small faint">The questions you get next are built from this moment, so a real one beats a tidy one. Rough notes are fine.</p>
        </>
      )}

      {purpose === 'know' && (
        <>
          <label className="field">
            <span>What do you want to be able to explain?</span>
            <input className="input" autoFocus={!old} value={anchor} onChange={(e) => setAnchor(e.target.value)} placeholder="The subject, in your own words" />
          </label>
          <div className="field">
            <span>Questions you want answered, in your own words</span>
            <div className="stack gap-8">
              {questions.map((q, i) => (
                <input key={i} className="input" value={q} onChange={(e) => setQuestions((qs) => qs.map((x, j) => (j === i ? e.target.value : x)))} placeholder={['Why …?', 'How did …?', 'What …?'][i] ?? 'Another question'} aria-label={`Question ${i + 1}`} />
              ))}
            </div>
            {questions.length < 5 && (
              <div>
                <button className="btn quiet" style={{ marginLeft: -10 }} onClick={() => setQuestions((qs) => [...qs, ''])}>
                  Add a question
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {purpose && (
        <div className="row gap-12">
          <button className="btn primary" disabled={!ready || !!busy} onClick={() => run('Preparing', async () => set(await api.orientStart({ deckId, bookId, purpose, anchor, audience, due, baseline, questions, replace: !!old })))}>
            {busy ? 'Preparing…' : old ? 'Make new questions' : 'Continue'}
          </button>
          {old && <button className="btn quiet" disabled={!!busy} onClick={keep}>Keep what I have</button>}
          <span className="small faint">{busy ? 'The tutor is reading the whole book for this. It can take a minute or two.' : 'The book stays shut for now.'}</span>
        </div>
      )}
    </>
  )
}

function Cases({ o, set, run, busy }: { o: Orientation; set: Set; run: Run; busy: string | null }) {
  const [i, setI] = useState(0)
  const [answers, setAnswers] = useState(() => {
    const draft = JSON.parse(sessionStorage.getItem(`cases-${o.id}`) ?? '[]') as { rowId: number; guess: string; sure: boolean }[]
    return o.rows.map((r) => draft.find((d) => d.rowId === r.id) ?? { rowId: r.id, guess: '', sure: false })
  })
  useEffect(() => sessionStorage.setItem(`cases-${o.id}`, JSON.stringify(answers)), [o.id, answers])
  const row = o.rows[i]
  const a = answers[i]
  const patch = (p: Partial<(typeof answers)[number]>) => setAnswers((as) => as.map((x, j) => (j === i ? { ...x, ...p } : x)))
  const last = i === o.rows.length - 1

  return (
    <>
      <span className="label">Before you open the book  ·  {i + 1} of {o.rows.length}</span>
      {o.purpose !== 'know' && <p className="muted">{row.label}</p>}
      <p className="question">{row.prompt}</p>
      <textarea key={row.id} className="input" style={{ minHeight: 96 }} autoFocus placeholder="A sentence or two. “I do not know” is a fair answer." value={a.guess} onChange={(e) => patch({ guess: e.target.value })} aria-label="Your answer" />
      <div className="seg" role="group" aria-label="How sure are you?">
        <button className={!a.sure ? 'on' : ''} onClick={() => patch({ sure: false })}>Guess</button>
        <button className={a.sure ? 'on' : ''} onClick={() => patch({ sure: true })}>Sure</button>
      </div>
      <div className="row gap-12">
        {i > 0 && <button className="btn quiet" onClick={() => setI(i - 1)} disabled={!!busy}>Back</button>}
        {!last && <button className="btn primary" onClick={() => setI(i + 1)}>Next</button>}
        {last && (
          <button className="btn primary" disabled={!!busy} onClick={() => run('Locking in', async () => set(await api.orientAnswers(o.id, answers)))}>
            {busy ? 'Locking in…' : 'Lock in my answers'}
          </button>
        )}
        <span className="small faint">No answers are shown yet. Wrong ones tell the book where to start.</span>
      </div>
    </>
  )
}

function BookMap({ o, set, run, busy }: { o: Orientation; set: Set; run: Run; busy: string | null }) {
  const [pick, setPick] = useState(o.suggest?.ord ?? o.toc[0]?.ord ?? 0)
  return (
    <>
      <span className="label">{o.book.title}{o.book.author ? `  ·  ${o.book.author}` : ''}</span>
      {o.thesis ? (
        <div className="stack gap-8">
          <div className="passage">{o.thesis.text}</div>
          <span className="small faint">The author's own words{o.thesis.section ? `, from ${o.thesis.section}` : ''}.</span>
        </div>
      ) : (
        <p className="muted">The author never states the book's aim in one sentence, so none is shown.</p>
      )}
      <div className="stack">
        <div className="between" style={{ paddingBottom: 10 }}>
          <h2>Where do you start?</h2>
          <span className="small faint">The author's contents. Your questions sit where the book takes them up.</span>
        </div>
        {o.toc.map((t) => {
          const mine = o.rows.filter((r) => r.sectionOrd === t.ord)
          return (
            <label key={t.ord} className="choice">
              <input type="radio" name="start" checked={pick === t.ord} onChange={() => setPick(t.ord)} />
              <div className="stack gap-4 grow">
                <span className={mine.length ? 'strong' : ''}>{t.title}</span>
                {mine.map((r) => (
                  <span key={r.id} className="small muted">{r.label}</span>
                ))}
                {o.suggest?.ord === t.ord && <span className="small"><span className="strong">Suggested.</span> {o.suggest.reason}</span>}
              </div>
            </label>
          )
        })}
      </div>
      <div className="row">
        <button className="btn primary" disabled={!!busy} onClick={() => run('Saving', async () => set(await api.orientChoose(o.id, pick)))}>
          Start here
        </button>
      </div>
    </>
  )
}

function Surprise({ o, set, run, busy }: { o: Orientation; set: Set; run: Run; busy: string | null }) {
  const [text, setText] = useState(o.commitment)
  const s = o.surprise
  return (
    <>
      {s && s.passage ? (
        <>
          <span className="label">{o.book.title}{s.section ? `  ·  ${s.section}` : ''}</span>
          <div className="passage">{s.passage}</div>
          <div className="yours">
            <span className="label">{s.label}</span>
            <span className="muted" style={{ whiteSpace: 'pre-wrap' }}>You answered: {s.guess || 'nothing yet'}</span>
          </div>
        </>
      ) : (
        <p className="muted">The tutor found no single passage to set against your answers. The chapter you chose is the place to begin.</p>
      )}
      <label className="field">
        <span>{o.purpose === 'know' ? 'Who will you explain this to, and when?' : 'When will you use this? Name the moment and what you will try.'}</span>
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={o.purpose === 'know' ? 'On Sunday I will tell … why …' : 'When … happens this week, I will …'} />
      </label>
      <div className="row gap-12">
        <button className="btn primary" disabled={!!busy} onClick={() => run('Saving', async () => set(await api.orientCommit(o.id, text)))}>
          Finish
        </button>
        <span className="small faint">Next you get your grid: one row per question, filled in your words as you read.</span>
      </div>
    </>
  )
}

const STATE = { white: 'Untouched', amber: 'Not verified', green: 'Verified' }

function Grid({ o, set, run, busy, problem, reload }: { o: Orientation; set: Set; run: Run; busy: string | null; problem: string | null; reload: () => void }) {
  const nav = useNavigate()
  const [adding, setAdding] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const [applied, setApplied] = useState('')
  const [confirm, setConfirm] = useState(false)
  const here = `/orient/${o.deck.id}/${o.book.id}`
  const open = (r: OrientRow) => run(`open-${r.id}`, async () => {
    const res = await api.orientOpenRow(r.id)
    nav(`/learn/${res.deckId}?idea=${res.ideaId}&back=${encodeURIComponent(here)}`)
  })
  const start = o.toc.find((t) => t.ord === o.startOrd)
  const rows = [...o.rows].sort((a, b) => Number(b.sureWrong) - Number(a.sureWrong))
  const last = o.purpose === 'know' ? 'Told it' : 'What I changed'

  return (
    <Layout width="w-1240">
      <div className="stack gap-8">
        <span className="label"><Link to={`/decks/${o.deck.id}`}>{o.deck.name}</Link></span>
        <h1>{o.book.title}</h1>
        <p className="muted">
          {o.purpose === 'apply' ? 'For: ' : o.purpose === 'change' ? 'To change: ' : 'To explain: '}{o.anchor}
          {o.due ? `  ·  due ${new Date(`${o.due}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}` : ''}
        </p>
        {o.commitment && <p className="small faint">{o.commitment}</p>}
      </div>
      <div className="row">
        {start && <Link className="btn secondary" to={`/library/${o.book.id}/read/${start.ord}?back=${encodeURIComponent(here)}`}>Read {start.title}</Link>}
        <Link className="btn quiet" to={`/learn/${o.deck.id}`}>Learn the next idea in order</Link>
      </div>
      <Problem message={problem} />
      <div className="grid-table">
        <div className="grid-row head label">
          <span>{o.purpose === 'know' ? 'Question' : 'Decision'}</span>
          <span>First answer</span>
          <span>The author</span>
          <span>My explanation, book closed</span>
          <span>{last}</span>
        </div>
        {rows.map((r) => (
          <div key={r.id} className={`grid-row ${r.sureWrong ? 'flag' : ''}`}>
            <div className="stack gap-8">
              <span className="strong">{r.label}</span>
              <span><span className={`tag state-${r.color}`}>{STATE[r.color]}</span></span>
              {r.sureWrong && <span className="small c-learn">You were sure, and the author disagrees.</span>}
              {r.color !== 'green' && (
                <div>
                  <button className="btn secondary" disabled={!!busy} onClick={() => open(r)}>
                    {busy === `open-${r.id}` ? 'Opening…' : r.guess === null ? 'Answer first' : r.ideaOpen ? 'Continue' : r.explanation ? 'Try again' : 'Read and explain'}
                  </button>
                </div>
              )}
            </div>
            <div className="cell">{r.guess === null ? <span className="faint">Not answered</span> : <>{r.guess || <span className="faint">Left blank</span>}{r.guess && <span className="small faint"> ({r.sure ? 'sure' : 'guess'})</span>}</>}</div>
            <div className="cell">
              {r.passage ? <span className="serif clamp">{r.passage}</span> : <span className="faint">{r.guess === null ? 'Answer first, then read.' : 'Not read yet'}</span>}
              {r.section && <span className="small faint">{r.section}</span>}
            </div>
            <div className="cell">{r.explanation ? <>{r.explanation}{r.verdict && r.verdict !== 'solid' && <span className="small faint">{r.verdict === 'partly' ? 'Partly there' : 'Not yet'}</span>}</> : <span className="faint">Empty</span>}</div>
            <div className="cell">
              {editing === r.id ? (
                <form className="stack gap-8" onSubmit={(e) => { e.preventDefault(); run('Saving', async () => { set(await api.orientUpdateRow(r.id, { applied })); setEditing(null) }) }}>
                  <textarea className="input" autoFocus value={applied} onChange={(e) => setApplied(e.target.value)} placeholder={o.purpose === 'apply' ? 'What did you change in the real work?' : o.purpose === 'change' ? 'What did you do differently, and what happened?' : 'Who did you explain it to, and what did you say?'} />
                  <div className="row">
                    <button className="btn primary" type="submit">Save</button>
                    <button className="btn quiet" type="button" onClick={() => setEditing(null)}>Cancel</button>
                  </div>
                </form>
              ) : (
                <>
                  {r.applied ? <span>{r.applied}</span> : <span className="faint">Empty</span>}
                  <div><button className="btn quiet" style={{ marginLeft: -10 }} onClick={() => { setEditing(r.id); setApplied(r.applied) }}>{r.applied ? 'Edit' : 'Write it'}</button></div>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); run('Adding', async () => { set(await api.orientAddRow(o.id, adding)); setAdding('') }) }}>
        <input className="input" style={{ maxWidth: 560 }} value={adding} onChange={(e) => setAdding(e.target.value)} placeholder={o.purpose === 'apply' ? 'Add a decision the work needs' : o.purpose === 'change' ? 'Add a choice you keep facing' : 'Add a question the book raised'} aria-label="New row" />
        <button className="btn secondary" type="submit" disabled={adding.trim().length < 4 || !!busy}>Add</button>
      </form>
      <div className="row" style={{ marginLeft: -10 }}>
        <Link className="btn quiet" to={`${here}?goals=1`}>Change my goals</Link>
        <button className="btn quiet danger" onClick={() => setConfirm(true)}>Start this book over</button>
      </div>
      {confirm && (
        <div className="notice stack gap-12">
          <p>Remove this grid and begin the book again? Cards you already made stay in the deck.</p>
          <div className="row">
            <button className="btn secondary danger" onClick={() => run('Removing', async () => { await api.orientRestart(o.id); setConfirm(false); reload() })}>Start over</button>
            <button className="btn quiet" onClick={() => setConfirm(false)}>Keep it</button>
          </div>
        </div>
      )}
    </Layout>
  )
}
