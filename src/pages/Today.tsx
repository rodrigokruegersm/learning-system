import { Link, useNavigate } from 'react-router-dom'
import { api } from '../api.ts'
import { CountsInline, Layout, Problem } from '../components/Layout.tsx'
import { useLoad } from '../hooks.ts'
import { STAGE } from './Library.tsx'

export function TodayPage() {
  const { data, error } = useLoad(api.today, [])
  const nav = useNavigate()
  const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
  const cards = data ? data.total.new + data.total.learn + data.total.review : 0
  const first = data?.decks[0]

  return (
    <Layout width="w-640">
      <div className="stack gap-24" style={{ paddingTop: 40 }}>
        <p className="small faint">{date}</p>
        <Problem message={error} />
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
            <p className="muted">Nothing is due. Add cards, or come back tomorrow.</p>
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
        {data && data.hasDecks && <p className="small faint">Studied on {data.studiedDays} of the last 7 days.</p>}
      </div>
    </Layout>
  )
}
