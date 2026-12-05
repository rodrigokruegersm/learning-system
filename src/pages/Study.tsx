import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, type Next, type StudyChoice } from '../api.ts'
import { CardView } from '../components/CardView.tsx'
import { Problem, useTheme } from '../components/Layout.tsx'
import { useKeys } from '../hooks.ts'

const GRADES: [1 | 2 | 3 | 4, string][] = [
  [1, 'Again'],
  [2, 'Hard'],
  [3, 'Good'],
  [4, 'Easy'],
]

const LETTERS = ['A', 'B', 'C', 'D'] as const

type SessionSnap = {
  answered: number
  correct: number
  streak: number
  bestStreak: number
  xp: number
}

const EMPTY_SESSION: SessionSnap = { answered: 0, correct: 0, streak: 0, bestStreak: 0, xp: 0 }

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
  const [pickedId, setPickedId] = useState<string | null>(null)
  const [lastXp, setLastXp] = useState<number>(0)
  const [session, setSession] = useState<SessionSnap>(EMPTY_SESSION)
  const [initialTotal, setInitialTotal] = useState<number>(0)
  const [menu, setMenu] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [timeUp, setTimeUp] = useState(false)
  const [busy, setBusy] = useState(false)
  const shownAt = useRef(Date.now())
  const history = useRef<SessionSnap[]>([])
  const endAt = useRef(minutes ? Date.now() + minutes * 60_000 : 0)

  const load = useCallback(async () => {
    try {
      if (endAt.current && Date.now() > endAt.current) {
        setTimeUp(true)
        return
      }
      const n = await api.next(deckId)
      if (!n.card && all) {
        const today = await api.today()
        const other = today.decks.find((d) => d.id !== deckId)
        if (other) {
          nav(`/study/${other.id}?all=1${minutes ? `&minutes=${minutes}` : ''}`, { replace: true })
          return
        }
      }
      setNext(n)
      const dueNow = n.counts.new + n.counts.learn + n.counts.review
      setInitialTotal((prev) => (prev === 0 && dueNow > 0 ? dueNow : prev))
      setRevealed(false)
      setPickedId(null)
      setLastXp(0)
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
  const choices = card?.choices ?? []
  const hasChoices = choices.length >= 2
  const picked = pickedId != null ? choices.find((c) => c.id === pickedId) ?? null : null
  const pickedRight = picked ? picked.correct : null
  const suggestedRating: 1 | 2 | 3 | 4 = pickedRight === false ? 1 : 3

  const pickChoice = (choice: StudyChoice) => {
    if (!card || revealed) return
    setPickedId(choice.id)
    setRevealed(true)
    const gained = choice.correct ? 10 + Math.min(session.streak, 5) * 5 : 2
    setLastXp(gained)
  }

  const reveal = () => {
    if (!card || revealed) return
    setRevealed(true)
    setLastXp(0)
  }

  const grade = async (rating: 1 | 2 | 3 | 4) => {
    if (!card || busy) return
    setBusy(true)
    try {
      const res = await api.answer(card.id, rating, Date.now() - shownAt.current)
      history.current.push(session)
      const wasCorrect = picked ? picked.correct : rating >= 3
      const nextStreak = wasCorrect ? session.streak + 1 : 0
      const xpGain = lastXp || (wasCorrect ? 10 + Math.min(session.streak, 5) * 5 : 2)
      setSession({
        answered: session.answered + 1,
        correct: session.correct + (wasCorrect ? 1 : 0),
        streak: nextStreak,
        bestStreak: Math.max(session.bestStreak, nextStreak),
        xp: session.xp + xpGain,
      })
      setNote(
        res.suspended
          ? 'That card keeps slipping, so it is now suspended as a leech. Rewrite it in Browse when you have a moment.'
          : res.leech
            ? 'That card keeps slipping. It is now tagged as a leech.'
            : null,
      )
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
      const prev = history.current.pop()
      if (prev) setSession(prev)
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
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return
      if (!card) return

      if (!revealed) {
        if (hasChoices) {
          const numIdx = ['1', '2', '3', '4'].indexOf(e.key)
          const letIdx = ['a', 'b', 'c', 'd'].indexOf(e.key.toLowerCase())
          const idx = numIdx >= 0 ? numIdx : letIdx
          if (idx >= 0 && choices[idx]) {
            e.preventDefault()
            pickChoice(choices[idx])
            return
          }
        }
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault()
          reveal()
          return
        }
      } else {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault()
          grade(suggestedRating)
          return
        }
        if (['1', '2', '3', '4'].includes(e.key)) {
          e.preventDefault()
          grade(Number(e.key) as 1 | 2 | 3 | 4)
          return
        }
      }

      if (e.key === 'z') undo()
      else if (e.key === 'e') edit()
      else if (e.key === '-') act('bury')
      else if (e.key === '@') act('suspend')
      else if (e.key === 'Escape') setMenu(false)
    },
    [card, revealed, busy, deckId, hasChoices, choices, suggestedRating, session, picked, lastXp],
  )

  const counts = next?.counts
  const remainingDue = counts ? counts.new + counts.learn + counts.review : 0
  const progressDenom = Math.max(initialTotal, session.answered + remainingDue, 1)
  const progressPct = Math.min(100, Math.round((session.answered / progressDenom) * 100))
  const finished = timeUp || (next && !card)
  const waitMin = next?.nextLearnAt ? Math.max(1, Math.round((next.nextLearnAt - Date.now()) / 60_000)) : 0
  const accuracyPct = session.answered > 0 ? Math.round((session.correct / session.answered) * 100) : null
  const liveStreak = picked ? (picked.correct ? session.streak + 1 : 0) : session.streak
  const liveXp = session.xp + (picked ? lastXp : 0)

  return (
    <div className="focus">
      <div className="focus-bar">
        <Link to={all ? '/' : `/decks/${deckId}`}>
          {deckName || ' '}
        </Link>
        <div className="hud-progress" aria-label={`Session progress: ${progressPct}%`}>
          <div className="hud-progress-fill" style={{ width: `${finished ? 100 : progressPct}%` }} />
        </div>
        <div className="hud-pills">
          {liveStreak > 0 && (
            <span className={`hud-pill streak ${liveStreak >= 3 ? 'hot' : ''}`} title="Current streak">
              <span aria-hidden="true">🔥</span> {liveStreak}
            </span>
          )}
          {liveXp > 0 && (
            <span className="hud-pill xp num" title="Session XP">
              {liveXp} XP
            </span>
          )}
          {counts && card && (
            <span className="counts num" aria-label={`${counts.new} new, ${counts.learn} learning, ${counts.review} to review`}>
              <span className={`c-new ${card.kind === 'new' ? 'cur' : ''}`}>{counts.new}</span>
              <span className={`c-learn ${card.kind === 'learn' ? 'cur' : ''}`}>{counts.learn}</span>
              <span className={`c-due ${card.kind === 'review' ? 'cur' : ''}`}>{counts.review}</span>
            </span>
          )}
        </div>
      </div>

      {finished && (
        <div className="card-area">
          <div className="stack gap-8">
            <span className="label">{timeUp ? 'Session complete' : 'Deck clear'}</span>
            <h1>{timeUp ? 'Time is up.' : session.answered > 0 ? 'Nice run.' : 'Finished for now.'}</h1>
            <p className="muted">
              {session.answered
                ? `You reviewed ${session.answered} ${session.answered === 1 ? 'card' : 'cards'} this session.`
                : 'Nothing was due.'}
              {!timeUp && waitMin ? ` ${next!.counts.learn} ${next!.counts.learn === 1 ? 'card comes' : 'cards come'} back in about ${waitMin} ${waitMin === 1 ? 'minute' : 'minutes'}.` : ''}
            </p>
          </div>
          {session.answered > 0 && (
            <div className="score-grid">
              <div className="score-tile">
                <span className="label">Accuracy</span>
                <span className="figure num">{accuracyPct}%</span>
                <span className="small faint">{session.correct} of {session.answered} right</span>
              </div>
              <div className="score-tile">
                <span className="label">Best streak</span>
                <span className="figure num">{session.bestStreak}</span>
                <span className="small faint">{session.bestStreak >= 3 ? 'On fire' : 'Keep building'}</span>
              </div>
              <div className="score-tile">
                <span className="label">XP earned</span>
                <span className="figure num">+{session.xp}</span>
                <span className="small faint">This session</span>
              </div>
            </div>
          )}
          <div className="row">
            <Link className="btn primary" to="/">
              Done
            </Link>
            {!timeUp && waitMin > 0 && (
              <button className="btn secondary" onClick={load}>
                Check again
              </button>
            )}
            {session.answered > 0 && (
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
            <CardView html={card.front} css={card.css} className={revealed && !hasChoices && card.css == null ? 'small-q' : ''} />

            {hasChoices ? (
              <div className="mc-grid" role="radiogroup" aria-label="Answer choices">
                {choices.map((ch, idx) => {
                  const isPicked = pickedId === ch.id
                  let stateClass = ''
                  if (revealed) {
                    if (ch.correct) stateClass = 'correct'
                    else if (isPicked) stateClass = 'wrong'
                    else stateClass = 'dim'
                  }
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      className={`mc-box ${stateClass}`}
                      disabled={revealed}
                      onClick={() => pickChoice(ch)}
                    >
                      <span className="mc-key num">
                        {revealed && ch.correct ? '✓' : revealed && isPicked && !ch.correct ? '✕' : LETTERS[idx] ?? idx + 1}
                      </span>
                      <span className="mc-text">{ch.text}</span>
                    </button>
                  )
                })}
              </div>
            ) : (
              revealed && (
                <>
                  {card.css == null && <hr className="rule" />}
                  <CardView html={card.back} css={card.css} />
                </>
              )
            )}

            {revealed && picked && (
              <div className={`mc-banner ${picked.correct ? 'good' : 'miss'}`}>
                <span className="strong">
                  {picked.correct
                    ? liveStreak >= 3
                      ? `${liveStreak} in a row!`
                      : 'Spot on.'
                    : 'Not quite — this one will come back soon.'}
                </span>
                <span className="small num">+{lastXp} XP</span>
              </div>
            )}

            {revealed && card.origin && (
              <div className="origin">
                <span className="label">From your highlight</span>
                <blockquote className="cite full">{card.origin.passage}</blockquote>
                {card.origin.explanation && (
                  <p className="small muted">
                    <span className="strong">You wrote:</span> {card.origin.explanation}
                  </p>
                )}
                {card.origin.bookId && (
                  <div>
                    <Link
                      className="small"
                      style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}
                      to={`/library/${card.origin.bookId}/read/${card.origin.ord}?at=${card.origin.start}&back=${encodeURIComponent(location.pathname + location.search)}`}
                    >
                      Open the page
                    </Link>
                  </div>
                )}
              </div>
            )}

            {revealed && (card.source || card.leech) && (
              <p className="small faint">
                {card.source}
                {card.source && card.leech ? '  ·  ' : ''}
                {card.leech ? 'Leech' : ''}
              </p>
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
                {hasChoices ? (
                  <button className="btn quiet" onClick={reveal}>
                    Skip &amp; reveal <span className="key">Space</span>
                  </button>
                ) : (
                  <>
                    <button className="btn primary" onClick={reveal}>
                      Show answer
                    </button>
                    <span className="key">Space</span>
                  </>
                )}
              </div>
            ) : (
              <div className="grades">
                {GRADES.map(([r, label]) => (
                  <div className="grade" key={r}>
                    <span className="small muted">{card.intervals[r]}</span>
                    <button
                      className={`btn ${r === suggestedRating ? 'primary' : 'secondary'}`}
                      onClick={() => grade(r)}
                      disabled={busy}
                    >
                      {label} <span className="key">{r === suggestedRating ? '↵' : r}</span>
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
