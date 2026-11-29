import type { DB } from './db.ts'
import { allDecks, subtreeIds } from './decks.ts'
import { dayDiff, dayStart, DAY_MS } from './time.ts'

export type Stats = {
  today: { cards: number; minutes: number; correctPct: number | null }
  retention: { pct: number | null; reviews: number; target: number | null }
  forecast: number[]
  forecastTotal: number
  calendar: { day: number; count: number }[]
  cards: { label: string; count: number }[]
  answers: { label: string; count: number }[]
  totalCards: number
}

const FORECAST_DAYS = 21
const CALENDAR_WEEKS = 26

/** Statistics for one deck (with its sub-decks) or, when deckId is null, for everything. */
export function stats(db: DB, deckId: number | null, target: number | null, now = Date.now()): Stats {
  const ids = deckId === null ? allDecks(db).map((d) => d.id) : subtreeIds(db, deckId)
  const inDecks = ids.length ? `c.deck_id IN (${ids.map(() => '?').join(',')})` : '0'
  const start = dayStart(now)

  const todayRows = db.prepare(`SELECT r.rating, r.duration_ms FROM revlog r JOIN cards c ON c.id = r.card_id WHERE r.imported = 0 AND r.review_at >= ? AND ${inDecks}`).all(start, ...ids) as { rating: number; duration_ms: number }[]
  const right = todayRows.filter((r) => r.rating > 1).length
  const today = {
    cards: todayRows.length,
    minutes: Math.round(todayRows.reduce((a, r) => a + r.duration_ms, 0) / 60_000),
    correctPct: todayRows.length ? Math.round((right / todayRows.length) * 100) : null,
  }

  // "True retention": of the cards that were already in review, how many you still knew.
  const month = db.prepare(`SELECT r.rating FROM revlog r JOIN cards c ON c.id = r.card_id WHERE r.review_at >= ? AND r.prev_state = 2 AND ${inDecks}`).all(start - 29 * DAY_MS, ...ids) as { rating: number }[]
  const retention = { pct: month.length ? Math.round((month.filter((r) => r.rating > 1).length / month.length) * 100) : null, reviews: month.length, target }

  const dueRows = db.prepare(`SELECT c.due FROM cards c WHERE ${inDecks} AND c.suspended = 0 AND c.state != 0 AND c.due < ?`).all(...ids, start + FORECAST_DAYS * DAY_MS) as { due: number }[]
  const forecast = Array.from({ length: FORECAST_DAYS }, () => 0)
  for (const r of dueRows) forecast[Math.max(0, dayDiff(now, Math.max(r.due, start)))]++ // overdue cards count as today

  const first = start - (CALENDAR_WEEKS * 7 - 1) * DAY_MS
  const cal = new Map<number, number>()
  const calRows = db.prepare(`SELECT r.review_at FROM revlog r JOIN cards c ON c.id = r.card_id WHERE r.review_at >= ? AND ${inDecks}`).all(first, ...ids) as { review_at: number }[]
  for (const r of calRows) {
    const d = dayStart(r.review_at)
    cal.set(d, (cal.get(d) ?? 0) + 1)
  }
  const calendar = Array.from({ length: CALENDAR_WEEKS * 7 }, (_, i) => {
    const day = dayStart(first + i * DAY_MS + DAY_MS / 2)
    return { day, count: cal.get(day) ?? 0 }
  })

  const count = (sql: string, ...args: number[]) => (db.prepare(`SELECT COUNT(*) AS n FROM cards c WHERE ${inDecks} AND ${sql}`).get(...ids, ...args) as { n: number }).n
  const cards = [
    { label: 'New, not yet seen', count: count('c.suspended = 0 AND c.state = 0') },
    { label: 'Learning', count: count('c.suspended = 0 AND c.state IN (1, 3)') },
    { label: 'Young, under 21 days', count: count('c.suspended = 0 AND c.state = 2 AND c.interval < 21') },
    { label: 'Mature', count: count('c.suspended = 0 AND c.state = 2 AND c.interval >= 21') },
    { label: 'Suspended', count: count('c.suspended = 1') },
  ]

  const answerRows = db.prepare(`SELECT r.rating, COUNT(*) AS n FROM revlog r JOIN cards c ON c.id = r.card_id WHERE r.review_at >= ? AND ${inDecks} GROUP BY r.rating`).all(start - 29 * DAY_MS, ...ids) as { rating: number; n: number }[]
  const answers = ['Again', 'Hard', 'Good', 'Easy'].map((label, i) => ({ label, count: answerRows.find((r) => r.rating === i + 1)?.n ?? 0 }))

  return { today, retention, forecast, forecastTotal: forecast.reduce((a, b) => a + b, 0), calendar, cards, answers, totalCards: cards.reduce((a, c) => a + c.count, 0) }
}
