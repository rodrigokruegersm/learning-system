import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, type Next } from '../api.ts'
import { CardView } from '../components/CardView.tsx'
import { Problem, useTheme } from '../components/Layout.tsx'
import { useKeys } from '../hooks.ts'

const GRADES: [1 | 2 | 3 | 4, string][] = [
  [1, 'Again'],
  [2, 'Hard'],
  [3, 'Good'],
  [4, 'Easy'],
]

export function Study() {
  useTheme()
  const deckId = Number(useParams().deckId)
  const [params] = useSearchParams()
  const nav = useNavigate()
  const all = params.get('all') === '1'
  const minutes = Number(params.get('minutes')) || 0
  const [next, setNext] = useState<Next | null>(null)
  const [deckName, setDeckName] = useState('')
  const [revealed, setRevealed] = useState(false)
  const [typed, setTyped] = useState('')
  const [menu, setMenu] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [timeUp, setTimeUp] = useState(false)
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState<{ cardId: number; rating: 1 | 2 | 3 | 4; reason: string } | null>(null)
  const [checking, setChecking] = useState(false)
  const shownAt = useRef(Date.now())
  // One session lasts as long as this screen stays open, across decks. A timed session ends at a fixed moment.
  const answered = useRef(0)
  const endAt = useRef(minutes ? Date.now() + minutes * 60_000 : 0)

  const load = useCallback(async () => {
    try {
      if (endAt.current && Date.now() > endAt.current) {
        setTimeUp(true)
        return
      }
      const n = await api.next(deckId)
      if (!n.card && all) {
        // This deck is finished: move on to the next deck that has something due.
        const today = await api.today()
        const other = today.decks.find((d) => d.id !== deckId)
        if (other) {
          nav(`/study/${other.id}?all=1${minutes ? `&minutes=${minutes}` : ''}`, { replace: true })
          return
        }
      }
      setNext(n)
      setRevealed(false)
      setHint(null)
      setChecking(false)
      setTyped('')
      setMenu(false)
      setProblem(null)
      shownAt.current = Date.now()
    } catch (e) {
      setProblem((e as Error).message)
    }
  }, [deckId, all, minutes, nav])

  useEffect(() => {
    setNext(null)
    api.deck(deckId).then((d) => setDeckName(d.deck.fullName), () => undefined)
    load()
  }, [deckId, load])

  const card = next?.card ?? null

  // After the answer is shown, the tutor suggests a grade for what was typed. The learner still decides.
  const reveal = () => {
    setRevealed(true)
    if (!card || !typed.trim()) return
    const cardId = card.id
    setChecking(true)
    api.suggest(cardId, typed).then(
      (s) => {
        setHint({ cardId, ...s })
        setChecking(false)
      },
      () => setChecking(false),
    )
  }

  const grade = async (rating: 1 | 2 | 3 | 4) => {
    if (!card || busy) return
    setBusy(true)
    try {
      const res = await api.answer(card.id, rating, Date.now() - shownAt.current)
      answered.current += 1
      setNote(res.suspended ? 'That card keeps slipping, so it is now suspended as a leech. Rewrite it in Browse when you have a moment.' : res.leech ? 'That card keeps slipping. It is now tagged as a leech.' : null)
      await load()
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const act = async (action: 'bury' | 'suspend' | 'delete') => {
    if (!card) return
    try {
      await api.bulk([card.id], action)
      setNote(action === 'bury' ? 'Buried until tomorrow.' : action === 'suspend' ? 'Suspended. Find it in Browse to bring it back.' : 'Deleted.')
      await load()
    } catch (e) {
      setProblem((e as Error).message)
    }
  }

  const undo = async () => {
    try {
      const res = await api.undo()
      if (!res.undone) {
        setNote('Nothing to undo.')
        return
      }
      answered.current = Math.max(0, answered.current - 1)
      setNote('Took back your last answer.')
      if (res.undone.deckId !== deckId && !all) nav(`/study/${res.undone.deckId}`)
      else await load()
    } catch (e) {
      setProblem((e as Error).message)
    }
  }

  const edit = () => card && nav(`/edit/${card.noteId}?card=${card.id}&back=${encodeURIComponent(location.pathname + location.search)}`)

  useKeys(
    (e, typing) => {
      if (e.metaKey && e.key === 'z') {
        e.preventDefault()
        undo()
        return
      }
      if (typing) {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && card && !revealed) {
          e.preventDefault()
          reveal()
        }
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (!card) return
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        revealed ? grade(3) : reveal()
      } else if (revealed && ['1', '2', '3', '4'].includes(e.key)) grade(Number(e.key) as 1 | 2 | 3 | 4)
      else if (e.key === 'z') undo()
      else if (e.key === 'e') edit()
      else if (e.key === '-') act('bury')
      else if (e.key === '@') act('suspend')
      else if (e.key === 'Escape') setMenu(false)
    },
    [card, revealed, busy, deckId],
  )

  const counts = next?.counts
  const finished = timeUp || (next && !card)
  const waitMin = next?.nextLearnAt ? Math.max(1, Math.round((next.nextLearnAt - Date.now()) / 60_000)) : 0

  return (
    <div className="focus">
      <div className="focus-bar">
        <Link to={all ? '/' : `/decks/${deckId}`}>
          {deckName || ' '}
        </Link>
        {counts && card && (
          <span className="counts num" aria-label={`${counts.new} new, ${counts.learn} learning, ${counts.review} to review`}>
            <span className={`c-new ${card.kind === 'new' ? 'cur' : ''}`}>{counts.new}</span>
            <span className={`c-learn ${card.kind === 'learn' ? 'cur' : ''}`}>{counts.learn}</span>
            <span className={`c-due ${card.kind === 'review' ? 'cur' : ''}`}>{counts.review}</span>
          </span>
        )}
      </div>

      {finished && (
        <div className="card-area">
          <h1>{timeUp ? 'Time is up.' : 'Finished for now.'}</h1>
          <p className="muted">
            {answered.current ? `You answered ${answered.current} ${answered.current === 1 ? 'card' : 'cards'}.` : 'Nothing was due.'}
            {!timeUp && waitMin ? ` ${next!.counts.learn} ${next!.counts.learn === 1 ? 'card comes' : 'cards come'} back in about ${waitMin} ${waitMin === 1 ? 'minute' : 'minutes'}.` : ''}
          </p>
          <div className="row">
            <Link className="btn primary" to="/">
              Done
            </Link>
            {!timeUp && waitMin > 0 && (
              <button className="btn secondary" onClick={load}>
                Check again
              </button>
            )}
            {answered.current > 0 && (
              <button className="btn quiet" onClick={() => { setTimeUp(false); undo() }}>
                Undo last answer
              </button>
            )}
          </div>
          <Problem message={problem} />
        </div>
      )}

      {card && !timeUp && (
        <>
          <div className="card-area">
            {!revealed && <CardView html={card.front} css={card.css} />}
            {revealed && card.css == null && <CardView html={card.front} className="small-q" />}
            {revealed && card.css == null && <hr className="rule" />}
            {revealed && <CardView html={card.back} css={card.css} />}
            {revealed && card.origin && (
              <div className="origin">
                <blockquote className="cite full">{card.origin.passage}</blockquote>
                {card.origin.explanation && <p className="small muted"><span className="strong">You wrote:</span> {card.origin.explanation}</p>}
                {card.origin.bookId && <div><Link className="small" style={{ textDecoration: 'underline', textUnderlineOffset: 3 }} to={`/library/${card.origin.bookId}/read/${card.origin.ord}?at=${card.origin.start}&back=${encodeURIComponent(location.pathname + location.search)}`}>Open the page</Link></div>}
              </div>
            )}
            {revealed && (card.source || card.leech) && (
              <p className="small faint">
                {card.source}
                {card.source && card.leech ? '  ·  ' : ''}
                {card.leech ? 'Leech' : ''}
              </p>
            )}
            {!revealed && (
              <textarea className="input" style={{ minHeight: 96 }} placeholder="Type your answer. Optional." value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Your answer" />
            )}
            {revealed && typed.trim() && (
              <div className="yours">
                <span className="label">Your answer</span>
                <span style={{ fontSize: 16, lineHeight: '24px', whiteSpace: 'pre-wrap' }}>{typed}</span>
                {checking && <span className="small faint">The tutor is comparing it…</span>}
                {hint && hint.cardId === card.id && (
                  <span className="small muted">
                    The tutor suggests <span className="strong">{GRADES[hint.rating - 1][1]}</span>. {hint.reason} You decide.
                  </span>
                )}
              </div>
            )}
            {note && <p className="small faint">{note}</p>}
            <Problem message={problem} />
          </div>
          <div className="focus-bottom">
            <button className="btn quiet" onClick={edit}>
              Edit
            </button>
            {!revealed ? (
              <div className="row gap-12">
                <button className="btn primary" onClick={reveal}>
                  Show answer
                </button>
                <span className="key">{typed ? '⌘ Enter' : 'Space'}</span>
              </div>
            ) : (
              <div className="grades">
                {GRADES.map(([r, label]) => (
                  <div className="grade" key={r}>
                    <span className="small muted">{card.intervals[r]}</span>
                    <button className={`btn ${r === 3 ? 'primary' : 'secondary'}`} onClick={() => grade(r)} disabled={busy}>
                      {label} <span className="key">{r}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="menu-wrap">
              {menu && (
                <div className="menu" role="menu">
                  <button role="menuitem" onClick={undo}>Undo last answer <span className="key">Z</span></button>
                  <button role="menuitem" onClick={() => act('bury')}>Bury until tomorrow <span className="key">-</span></button>
                  <button role="menuitem" onClick={() => act('suspend')}>Suspend <span className="key">@</span></button>
                  <button role="menuitem" className="error" onClick={() => act('delete')}>Delete card</button>
                </div>
              )}
              <button className="btn quiet" onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu}>
                More
              </button>
            </div>
          </div>
        </>
      )}
      {!next && !timeUp && <div className="card-area"><Problem message={problem} /></div>}
    </div>
  )
}
