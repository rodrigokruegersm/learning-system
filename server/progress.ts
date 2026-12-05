import type { DB } from './db.ts'

export type ActivityKind = 'login' | 'card' | 'deck' | 'passage' | 'highlight' | 'learning'

const GOAL_KINDS = new Set<ActivityKind>(['card', 'deck', 'passage', 'highlight', 'learning'])

const DEFAULT_XP: Record<ActivityKind, number> = {
  login: 5,
  card: 10,
  deck: 25,
  passage: 15,
  highlight: 15,
  learning: 30,
}

const LEVELS: { minXp: number; title: string }[] = [
  { minXp: 0, title: 'Curious Reader' },
  { minXp: 100, title: 'Active Reader' },
  { minXp: 250, title: 'Sharp Mind' },
  { minXp: 500, title: 'Idea Hunter' },
  { minXp: 900, title: 'Synthesizer' },
  { minXp: 1400, title: 'Mental Architect' },
  { minXp: 2100, title: 'Polymath' },
  { minXp: 3000, title: 'Master Learner' },
]

export type LevelInfo = {
  number: number
  title: string
  xpIntoLevel: number
  xpForNext: number
  pct: number
}

export type DayChip = {
  day: string
  weekday: string
  isToday: boolean
  checkedIn: boolean
  completed: boolean
  xp: number
}

export type TodayLogItem = {
  id: number
  kind: ActivityKind
  label: string
  xp: number
  at: number
}

export type ProgressSummary = {
  today: string
  checkedInToday: boolean
  completedToday: boolean
  streak: number
  bestStreak: number
  totalActiveDays: number
  totalLoginDays: number
  totalXp: number
  todayXp: number
  level: LevelInfo
  week: DayChip[]
  quests: {
    passage: { done: boolean; count: number }
    deck: { done: boolean; cards: number; rounds: number }
    learning: { done: boolean; count: number }
  }
  todayLog: TodayLogItem[]
  counts: {
    passages: number
    decks: number
    cards: number
    learnings: number
    highlights: number
  }
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

export function formatLocalDay(ts = Date.now()): string {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function parseDay(raw?: string | null, now = Date.now()): string {
  if (raw && DAY_RE.test(raw.trim())) return raw.trim()
  return formatLocalDay(now)
}

export function shiftDay(day: string, deltaDays: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

function weekdayShort(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return names[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? ''
}

export function computeLevel(totalXp: number): LevelInfo {
  const xp = Math.max(0, Math.floor(totalXp))
  for (let i = LEVELS.length - 1; i >= 0; i--) {
    if (xp >= LEVELS[i].minXp) {
      if (i === LEVELS.length - 1) {
        const extra = xp - LEVELS[i].minXp
        const extraLevels = Math.floor(extra / 1000)
        const xpIntoLevel = extra % 1000
        return {
          number: LEVELS.length + extraLevels,
          title: extraLevels > 0 ? 'Grandmaster' : LEVELS[i].title,
          xpIntoLevel,
          xpForNext: 1000,
          pct: Math.min(100, Math.round((xpIntoLevel / 1000) * 100)),
        }
      }
      const nextMin = LEVELS[i + 1].minXp
      const span = nextMin - LEVELS[i].minXp
      const xpIntoLevel = xp - LEVELS[i].minXp
      return {
        number: i + 1,
        title: LEVELS[i].title,
        xpIntoLevel,
        xpForNext: span,
        pct: Math.min(100, Math.round((xpIntoLevel / span) * 100)),
      }
    }
  }
  return { number: 1, title: LEVELS[0].title, xpIntoLevel: 0, xpForNext: 100, pct: 0 }
}

export function computeStreaks(completedDays: Set<string>, today: string): { streak: number; bestStreak: number } {
  if (!completedDays.size) return { streak: 0, bestStreak: 0 }

  let streak = 0
  let cursor = completedDays.has(today) ? today : completedDays.has(shiftDay(today, -1)) ? shiftDay(today, -1) : null
  while (cursor && completedDays.has(cursor)) {
    streak++
    cursor = shiftDay(cursor, -1)
  }

  const sorted = [...completedDays].sort()
  let bestStreak = 0
  let run = 0
  let prev: string | null = null
  for (const day of sorted) {
    if (prev && shiftDay(prev, 1) === day) run++
    else run = 1
    if (run > bestStreak) bestStreak = run
    prev = day
  }
  return { streak, bestStreak }
}

export type RecordActivityInput = {
  kind: ActivityKind
  day?: string | null
  xp?: number
  label?: string
  refId?: number | null
  oncePerDay?: boolean
  oncePerRefPerDay?: boolean
}

export async function recordActivity(
  db: DB,
  input: RecordActivityInput,
  now = Date.now(),
): Promise<{ logged: boolean; xp: number; progress: ProgressSummary }> {
  const day = parseDay(input.day, now)
  const xp = Math.max(0, Math.min(200, Math.round(input.xp ?? DEFAULT_XP[input.kind])))
  const label = (input.label ?? '').trim().slice(0, 140)
  const refId = input.refId ?? null

  if (input.oncePerDay) {
    const existing = await db.get<{ id: number }>('SELECT id FROM activity_log WHERE day = ? AND kind = ? LIMIT 1', day, input.kind)
    if (existing) return { logged: false, xp: 0, progress: await getProgress(db, day, now) }
  }

  if (input.oncePerRefPerDay && refId !== null) {
    const existing = await db.get<{ id: number }>(
      'SELECT id FROM activity_log WHERE day = ? AND kind = ? AND ref_id = ? LIMIT 1',
      day,
      input.kind,
      refId,
    )
    if (existing) return { logged: false, xp: 0, progress: await getProgress(db, day, now) }
  }

  await db.insert(
    'INSERT INTO activity_log(day, kind, xp, label, ref_id, created_at) VALUES(?,?,?,?,?,?)',
    day,
    input.kind,
    xp,
    label,
    refId,
    now,
  )

  return { logged: true, xp, progress: await getProgress(db, day, now) }
}

type ActivityRow = {
  id: number
  day: string
  kind: ActivityKind
  xp: number
  label: string
  ref_id: number | null
  created_at: number
}

export async function getProgress(db: DB, rawToday?: string | null, now = Date.now()): Promise<ProgressSummary> {
  const today = parseDay(rawToday, now)
  const [rows, histRev, histMarks, histIdeas] = await Promise.all([
    db.all<ActivityRow>('SELECT id, day, kind, xp, label, ref_id, created_at FROM activity_log ORDER BY id DESC'),
    db.all<{ review_at: number }>('SELECT review_at FROM revlog WHERE imported = 0'),
    db.all<{ created_at: number }>("SELECT created_at FROM marks WHERE kind <> 'ink' AND by = 'me'"),
    db.all<{ done_at: number }>('SELECT done_at FROM ideas WHERE done_at IS NOT NULL'),
  ])

  const checkedInDays = new Set<string>()
  const completedDays = new Set<string>()
  const xpByDay = new Map<string, number>()

  let totalXp = 0
  let todayXp = 0
  const counts = { passages: 0, decks: 0, cards: 0, learnings: 0, highlights: 0 }
  const todayQuests = {
    passage: { done: false, count: 0 },
    deck: { done: false, cards: 0, rounds: 0 },
    learning: { done: false, count: 0 },
  }
  const todayLog: TodayLogItem[] = []

  for (const r of rows) {
    checkedInDays.add(r.day)
    if (GOAL_KINDS.has(r.kind)) completedDays.add(r.day)
    xpByDay.set(r.day, (xpByDay.get(r.day) ?? 0) + r.xp)
    totalXp += r.xp

    if (r.kind === 'passage') counts.passages++
    else if (r.kind === 'deck') counts.decks++
    else if (r.kind === 'card') counts.cards++
    else if (r.kind === 'learning') counts.learnings++
    else if (r.kind === 'highlight') counts.highlights++

    if (r.day === today) {
      todayXp += r.xp
      if (r.kind === 'passage' || r.kind === 'highlight') {
        todayQuests.passage.done = true
        todayQuests.passage.count++
      }
      if (r.kind === 'card') {
        todayQuests.deck.done = true
        todayQuests.deck.cards++
      }
      if (r.kind === 'deck') {
        todayQuests.deck.done = true
        todayQuests.deck.rounds++
      }
      if (r.kind === 'learning') {
        todayQuests.learning.done = true
        todayQuests.learning.count++
      }
      if (todayLog.length < 12) {
        todayLog.push({ id: r.id, kind: r.kind, label: r.label, xp: r.xp, at: r.created_at })
      }
    }
  }

  // Merge prior activity (reviews, highlights, finished ideas) recorded before activity_log existed so past days aren't lost.
  const histDays = new Set<string>()
  for (const r of histRev) histDays.add(formatLocalDay(r.review_at))
  for (const m of histMarks) histDays.add(formatLocalDay(m.created_at))
  for (const i of histIdeas) histDays.add(formatLocalDay(i.done_at))
  for (const d of histDays) {
    checkedInDays.add(d)
    completedDays.add(d)
    if (!xpByDay.has(d)) {
      xpByDay.set(d, 15)
      totalXp += 15
      if (d === today) todayXp += 15
    }
  }

  const { streak, bestStreak } = computeStreaks(completedDays, today)

  const week: DayChip[] = []
  for (let offset = -6; offset <= 0; offset++) {
    const day = shiftDay(today, offset)
    week.push({
      day,
      weekday: weekdayShort(day),
      isToday: offset === 0,
      checkedIn: checkedInDays.has(day),
      completed: completedDays.has(day),
      xp: xpByDay.get(day) ?? 0,
    })
  }

  return {
    today,
    checkedInToday: checkedInDays.has(today),
    completedToday: completedDays.has(today),
    streak,
    bestStreak,
    totalActiveDays: completedDays.size,
    totalLoginDays: checkedInDays.size,
    totalXp,
    todayXp,
    level: computeLevel(totalXp),
    week,
    quests: todayQuests,
    todayLog,
    counts,
  }
}
