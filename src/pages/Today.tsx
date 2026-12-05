import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, type Progress } from '../api.ts'
import { CountsInline, Layout, Problem } from '../components/Layout.tsx'
import { useLoad } from '../hooks.ts'
import { STAGE } from './Library.tsx'

export function TodayPage() {
  const { data, error, reload } = useLoad(api.today, [])
  const nav = useNavigate()
  const [liveProgress, setLiveProgress] = useState<Progress | null>(null)
  const [loggingKind, setLoggingKind] = useState<'passage' | 'learning' | null>(null)
  const [learningOpen, setLearningOpen] = useState(false)
  const [learningNote, setLearningNote] = useState('')
  const [toast, setToast] = useState<string | null>(null)

  const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
  const cards = data ? data.total.new + data.total.learn + data.total.review : 0
  const first = data?.decks[0]
  const progress = liveProgress ?? data?.progress ?? null
  const primaryBook = data?.books.find((b) => b.stage === 'reading') ?? data?.books[0] ?? null

  const logPassage = async () => {
    if (loggingKind) return
    setLoggingKind('passage')
    try {
      const res = await api.logActivity({
        kind: 'passage',
        xp: 15,
        label: primaryBook ? `Read a passage in ${primaryBook.title}` : 'Read a passage',
        refId: primaryBook?.id ?? null,
      })
      setLiveProgress(res.progress)
      setToast(`Passage logged! +${res.xp} XP · 🔥 ${res.progress.streak}-day streak`)
      reload()
    } finally {
      setLoggingKind(null)
    }
  }

  const submitLearning = async (e: FormEvent) => {
    e.preventDefault()
    if (loggingKind) return
    setLoggingKind('learning')
    try {
      const label = learningNote.trim() || 'Accomplished a daily learning'
      const res = await api.logActivity({
        kind: 'learning',
        xp: 25,
        label,
      })
      setLiveProgress(res.progress)
      setLearningNote('')
      setLearningOpen(false)
      setToast(`Learning registered! +${res.xp} XP · 🔥 ${res.progress.streak}-day streak`)
      reload()
    } finally {
      setLoggingKind(null)
    }
  }

  const questsDone = progress
    ? Number(progress.quests.passage.done) + Number(progress.quests.deck.done) + Number(progress.quests.learning.done)
    : 0

  return (
    <Layout width="w-640">
      <div className="stack gap-24" style={{ paddingTop: 24 }}>
        <p className="small faint">{date}</p>
        <Problem message={error} />

        {progress && (
          <section className={`streak-card ${progress.completedToday ? 'lit' : ''}`} aria-label="Daily learning streak">
            <div className="streak-head">
              <div className="row gap-12">
                <div className={`streak-flame ${progress.completedToday ? 'lit' : ''}`} aria-hidden="true">
                  🔥
                </div>
                <div className="stack gap-4">
                  <div className="row gap-8">
                    <span className="streak-count num">
                      {progress.streak} {progress.streak === 1 ? 'day' : 'days'}
                    </span>
                    <span className={`streak-status ${progress.completedToday ? 'lit' : ''}`}>
                      {progress.completedToday ? 'Flame lit today' : 'Checked in · 1 goal to go'}
                    </span>
                  </div>
                  <span className="small muted">
                    {progress.completedToday
                      ? `+${progress.todayXp} XP today · Best streak: ${progress.bestStreak} ${progress.bestStreak === 1 ? 'day' : 'days'}`
                      : `Complete 1 passage, deck, or learning below to keep your streak alive.`}
                  </span>
                </div>
              </div>
              <div className="level-box">
                <div className="between gap-8">
                  <span className="small strong">Lv {progress.level.number} · {progress.level.title}</span>
                  <span className="small faint num">{progress.totalXp} XP</span>
                </div>
                <div className="level-bar">
                  <div className="level-bar-fill" style={{ width: `${progress.level.pct}%` }} />
                </div>
              </div>
            </div>

            <div className="week-strip" role="list" aria-label="Last 7 days">
              {progress.week.map((d) => (
                <div key={d.day} className={`week-day ${d.isToday ? 'today' : ''} ${d.completed ? 'done' : d.checkedIn ? 'checked' : ''}`} role="listitem" title={`${d.day}: ${d.completed ? `${d.xp} XP` : d.checkedIn ? 'Checked in' : 'No activity'}`}>
                  <span className="week-dot num">{d.completed ? '✓' : d.isToday ? '•' : ''}</span>
                  <span className="week-lbl">{d.isToday ? 'Today' : d.weekday}</span>
                </div>
              ))}
            </div>

            <div className="quest-list">
              <div className="between">
                <span className="label">Daily quests ({questsDone}/3)</span>
                <span className="small faint">Any 1 lights your flame</span>
              </div>

              <div className={`quest-row ${progress.quests.passage.done ? 'done' : ''}`}>
                <span className="quest-check">{progress.quests.passage.done ? '✓' : ''}</span>
                <div className="stack grow">
                  <span className="strong">Read or highlight a passage</span>
                  <span className="small muted">
                    {progress.quests.passage.done
                      ? `${progress.quests.passage.count} logged today`
                      : 'Open a book or quick-log a passage you read (+15 XP)'}
                  </span>
                </div>
                <div className="row gap-8">
                  {primaryBook && (
                    <Link className="btn quiet small-btn" to={`/start/${primaryBook.id}`}>
                      Read
                    </Link>
                  )}
                  <button className="btn secondary small-btn" onClick={logPassage} disabled={loggingKind !== null}>
                    {progress.quests.passage.done ? '+1 passage' : 'Log read'}
                  </button>
                </div>
              </div>

              <div className={`quest-row ${progress.quests.deck.done ? 'done' : ''}`}>
                <span className="quest-check">{progress.quests.deck.done ? '✓' : ''}</span>
                <div className="stack grow">
                  <span className="strong">Review a deck</span>
                  <span className="small muted">
                    {progress.quests.deck.done
                      ? `${progress.quests.deck.cards} ${progress.quests.deck.cards === 1 ? 'card' : 'cards'}${progress.quests.deck.rounds ? ` · ${progress.quests.deck.rounds} ${progress.quests.deck.rounds === 1 ? 'round' : 'rounds'}` : ''} today`
                      : cards > 0
                        ? `${cards} ${cards === 1 ? 'card' : 'cards'} waiting (+10 XP each)`
                        : 'Finish a review round (+25 XP)'}
                  </span>
                </div>
                {first ? (
                  <button className="btn secondary small-btn" onClick={() => nav(`/study/${first.id}?all=1`)}>
                    Study
                  </button>
                ) : (
                  <Link className="btn quiet small-btn" to="/decks">
                    Decks
                  </Link>
                )}
              </div>

              <div className={`quest-row ${progress.quests.learning.done ? 'done' : ''}`}>
                <span className="quest-check">{progress.quests.learning.done ? '✓' : ''}</span>
                <div className="stack grow">
                  <span className="strong">Accomplish a learning</span>
                  <span className="small muted">
                    {progress.quests.learning.done
                      ? `${progress.quests.learning.count} logged today`
                      : 'Record 1 takeaway or finish an active recall (+25 XP)'}
                  </span>
                </div>
                <button className="btn secondary small-btn" onClick={() => setLearningOpen((o) => !o)}>
                  {learningOpen ? 'Cancel' : progress.quests.learning.done ? '+1 learning' : 'Log learning'}
                </button>
              </div>

              {learningOpen && (
                <form className="quick-log" onSubmit={submitLearning}>
                  <input
                    className="input"
                    placeholder="What clicked for you today? (optional)"
                    value={learningNote}
                    onChange={(e) => setLearningNote(e.target.value)}
                    autoFocus
                  />
                  <button className="btn primary" type="submit" disabled={loggingKind !== null}>
                    Save (+25 XP)
                  </button>
                </form>
              )}
            </div>

            {toast && <div className="mc-banner good">{toast}</div>}

            {progress.todayLog.length > 0 && (
              <div className="wins-row">
                {progress.todayLog.slice(0, 5).map((item) => (
                  <span key={item.id} className="win-chip">
                    <span>{item.label || item.kind}</span>
                    {item.xp > 0 && <span className="num">+{item.xp}</span>}
                  </span>
                ))}
              </div>
            )}
          </section>
        )}

        {data && !data.hasDecks && (
          <div className="stack gap-16">
            <h1>Nothing to study yet.</h1>
            <p className="muted">Bring in your Anki collection, or make a deck and add your first cards.</p>
            <div className="row">
              <Link className="btn primary" to="/decks">
                Go to decks
              </Link>
            </div>
          </div>
        )}
        {data && data.hasDecks && cards === 0 && (
          <div className="stack gap-8">
            <h1>You are done for today.</h1>
            <p className="muted">Nothing is due. Highlight more passages while reading, or come back tomorrow.</p>
          </div>
        )}
        {data && cards > 0 && first && (
          <>
            <div className="stack gap-8">
              <h1>
                {cards} {cards === 1 ? 'card' : 'cards'} today.
              </h1>
              <p className="muted">About {data.minutes} {data.minutes === 1 ? 'minute' : 'minutes'}.</p>
            </div>
            <div className="row">
              <button className="btn primary" onClick={() => nav(`/study/${first.id}?all=1`)}>
                Study now
              </button>
              <button className="btn secondary" onClick={() => nav(`/study/${first.id}?all=1&minutes=3`)}>
                3 minutes only
              </button>
            </div>
          </>
        )}
        {data && (
          <div className="stack">
            <span className="label" style={{ paddingBottom: 8 }}>Your books</span>
            <hr className="rule" />
            {data.books.map((b) => (
              <div key={b.id} className="kv wide" style={{ alignItems: 'center' }}>
                <span className="stack">
                  <span>{b.title}</span>
                  <span className="small faint" style={{ fontWeight: 400 }}>{STAGE[b.stage].note}</span>
                </span>
                <Link className={`btn ${b.stage === 'reading' ? 'quiet' : 'secondary'}`} to={`/start/${b.id}`}>{STAGE[b.stage].action}</Link>
              </div>
            ))}
            <Link className="kv wide" to="/library/add">
              <span>Add a book</span>
            </Link>
          </div>
        )}
        {data && cards > 0 && (
          <div className="stack">
            <hr className="rule" />
            <div className="kv wide">
              <span>All decks</span>
              <CountsInline c={data.total} />
            </div>
            {data.decks.map((d) => (
              <Link key={d.id} to={`/decks/${d.id}`} className="kv wide">
                <span>{d.name}</span>
                <CountsInline c={d.counts} />
              </Link>
            ))}
          </div>
        )}
        {data && data.learn.length > 0 && (
          <div className="stack">
            <span className="label" style={{ paddingBottom: 8 }}>New idea</span>
            <hr className="rule" />
            {data.learn.map((d) => (
              <Link key={d.id} to={`/learn/${d.id}`} className="kv wide">
                <span>{d.name}</span>
                <span className="muted">{d.inProgress ? 'Continue where you stopped' : 'One new idea from your books, about 10 minutes'}</span>
              </Link>
            ))}
          </div>
        )}
        {data && data.hasDecks && (
          <p className="small faint">
            Active on {progress ? progress.totalActiveDays : data.studiedDays} {((progress ? progress.totalActiveDays : data.studiedDays) === 1 ? 'day' : 'days')} total
            {progress ? ` · Logged in ${progress.totalLoginDays} ${progress.totalLoginDays === 1 ? 'day' : 'days'}` : ''}.
          </p>
        )}
      </div>
    </Layout>
  )
}
