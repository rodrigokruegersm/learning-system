import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../api.ts'
import { Layout, Problem } from '../components/Layout.tsx'
import { useLoad } from '../hooks.ts'

type Tip = { x: number; y: number; text: string } | null

export function StatsPage() {
  const [params, setParams] = useSearchParams()
  const deckId = Number(params.get('deck')) || null
  const decks = useLoad(api.decks, [])
  const { data: s, error } = useLoad(() => api.stats(deckId), [deckId])
  const progress = useLoad(api.progress, [])
  const [tip, setTip] = useState<Tip>(null)
  const show = (text: string) => (e: React.MouseEvent) => setTip({ x: e.clientX, y: e.clientY, text })
  const hide = () => setTip(null)

  const top = (decks.data?.decks ?? []).filter((d) => d.depth === 0)
  const max = s ? Math.max(1, ...s.forecast) : 1
  const active = s ? s.calendar.filter((d) => d.count > 0).map((d) => d.count).sort((a, b) => a - b) : []
  const level = (n: number) => {
    if (!n || !active.length) return 0
    const rank = active.filter((x) => x <= n).length / active.length
    return rank <= 0.25 ? 1 : rank <= 0.5 ? 2 : rank <= 0.75 ? 3 : 4
  }
  const weeks = s ? Array.from({ length: s.calendar.length / 7 }, (_, w) => s.calendar.slice(w * 7, w * 7 + 7)) : []
  const dayLabel = (i: number) => (i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : `In ${i} days`)
  const answersTotal = s ? s.answers.reduce((a, x) => a + x.count, 0) : 0
  const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : '')

  return (
    <Layout width="w-1040">
      <div className="between" style={{ marginTop: -16 }}>
        <h1>Stats</h1>
        <select className="input" style={{ width: 'auto', fontSize: 15, padding: '7px 12px' }} value={deckId ?? ''} onChange={(e) => setParams(e.target.value ? { deck: e.target.value } : {})} aria-label="Deck">
          <option value="">All decks</option>
          {top.map((d) => (
            <option key={d.id} value={d.id}>{d.name}</option>
          ))}
        </select>
      </div>
      <Problem message={error} />
      {progress.data && (
        <section className="habit-strip" aria-label="Habit and streak overview">
          <div className="score-tile highlight">
            <span className="label">Current streak</span>
            <span className="figure num">🔥 {progress.data.streak} {progress.data.streak === 1 ? 'day' : 'days'}</span>
            <span className="small faint">Best: {progress.data.bestStreak} {progress.data.bestStreak === 1 ? 'day' : 'days'}</span>
          </div>
          <div className="score-tile">
            <span className="label">Level {progress.data.level.number}</span>
            <span className="figure num">{progress.data.totalXp} XP</span>
            <span className="small faint">{progress.data.level.title}</span>
          </div>
          <div className="score-tile">
            <span className="label">Active days</span>
            <span className="figure num">{progress.data.totalActiveDays}</span>
            <span className="small faint">Logged in {progress.data.totalLoginDays} {progress.data.totalLoginDays === 1 ? 'day' : 'days'}</span>
          </div>
          <div className="score-tile">
            <span className="label">Milestones</span>
            <span className="figure num">{progress.data.counts.passages + progress.data.counts.highlights + progress.data.counts.decks + progress.data.counts.learnings}</span>
            <span className="small faint">{progress.data.counts.passages + progress.data.counts.highlights} passages · {progress.data.counts.decks} rounds · {progress.data.counts.learnings} learnings</span>
          </div>
        </section>
      )}
      {s && (
        <>
          <div className="row" style={{ gap: 64, alignItems: 'flex-start' }}>
            <div className="stack"><span className="figure">{s.today.cards}</span><span className="small muted">cards today</span></div>
            <div className="stack"><span className="figure">{s.today.minutes} min</span><span className="small muted">studied</span></div>
            <div className="stack"><span className="figure">{s.today.correctPct === null ? '–' : `${s.today.correctPct}%`}</span><span className="small muted">answered right today</span></div>
            <div className="stack">
              <span className="figure">{s.retention.pct === null ? '–' : `${s.retention.pct}%`}</span>
              <span className="small muted">
                {s.retention.pct === null ? 'kept after 30 days: no reviews yet' : `of ${s.retention.reviews} ${s.retention.reviews === 1 ? 'review' : 'reviews'} remembered, last 30 days`}
                {s.retention.target ? `. Target ${Math.round(s.retention.target * 100)}%` : ''}
              </span>
            </div>
          </div>
          <div className="row" style={{ gap: 72, alignItems: 'flex-start' }}>
            <div className="grow stack" style={{ gap: 36 }}>
              <section className="stack gap-12">
                <span className="strong">Reviews due, next {s.forecast.length} days</span>
                <div className="stack">
                  <div className="bars" role="img" aria-label={`Reviews due each day for the next ${s.forecast.length} days. ${s.forecast[0]} today.`}>
                    {s.forecast.map((n, i) => (
                      <div key={i} className="slot" onMouseMove={show(`${dayLabel(i)}: ${n} ${n === 1 ? 'review' : 'reviews'}`)} onMouseLeave={hide}>
                        <div className={`bar ${i === 0 ? 'today' : ''}`} style={{ height: n ? `${Math.max(3, (n / max) * 100)}%` : 0 }} />
                      </div>
                    ))}
                  </div>
                  <div className="row small faint" style={{ paddingTop: 6, gap: 0 }}>
                    <span style={{ width: 182 }}>Today</span>
                    <span style={{ width: 182 }}>In a week</span>
                    <span>In two weeks</span>
                  </div>
                </div>
                <span className="small muted">
                  {s.forecastTotal} {s.forecastTotal === 1 ? 'review' : 'reviews'} in total. About {Math.round(s.forecastTotal / s.forecast.length)} a day. {s.forecast[1]} tomorrow. Most in a day: {max === 1 && !s.forecastTotal ? 0 : max}.
                </span>
              </section>
              <section className="stack gap-12">
                <span className="strong">Days studied, last {weeks.length} weeks</span>
                <div className="heat" role="img" aria-label={`Cards answered per day over the last ${weeks.length} weeks. ${active.length} days studied.`}>
                  {weeks.map((w, i) => (
                    <div className="week" key={i}>
                      {w.map((d) => (
                        <div key={d.day} className={`cell l${level(d.count)}`} onMouseMove={show(`${new Date(d.day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}: ${d.count} ${d.count === 1 ? 'card' : 'cards'}`)} onMouseLeave={hide} />
                      ))}
                    </div>
                  ))}
                </div>
                <div className="row small faint" style={{ gap: 6 }}>
                  <span>Fewer cards</span>
                  <div className="heat">{[1, 2, 3, 4].map((l) => <div key={l} className={`cell l${l}`} />)}</div>
                  <span>More</span>
                  <span style={{ marginLeft: 12 }}>{active.length} {active.length === 1 ? 'day' : 'days'} studied.</span>
                </div>
              </section>
            </div>
            <div className="stack" style={{ width: 340, flex: 'none', gap: 36 }}>
              <section className="stack">
                <span className="strong" style={{ paddingBottom: 10, borderBottom: '1px solid var(--line)' }}>Cards</span>
                {s.cards.map((c) => (
                  <div key={c.label} className="between" style={{ padding: '9px 0', borderBottom: '1px solid var(--line)' }}>
                    <span className="muted grow">{c.label}</span>
                    <span className="num">{c.count.toLocaleString()}</span>
                    <span className="small faint" style={{ width: 44, textAlign: 'right' }}>{pct(c.count, s.totalCards)}</span>
                  </div>
                ))}
              </section>
              <section className="stack">
                <span className="strong" style={{ paddingBottom: 10, borderBottom: '1px solid var(--line)' }}>Answers, last 30 days</span>
                {s.answers.map((a) => (
                  <div key={a.label} className="between" style={{ padding: '9px 0', borderBottom: '1px solid var(--line)' }}>
                    <span className="muted grow">{a.label}</span>
                    <span className="num">{a.count.toLocaleString()}</span>
                    <span className="small faint" style={{ width: 44, textAlign: 'right' }}>{pct(a.count, answersTotal)}</span>
                  </div>
                ))}
              </section>
            </div>
          </div>
        </>
      )}
      {tip && <div className="tip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>}
    </Layout>
  )
}
