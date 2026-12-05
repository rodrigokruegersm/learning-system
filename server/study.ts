import type { DB } from './db.ts'
import { tx } from './db.ts'
import { fullName, subtreeIds } from './decks.ts'
import { resolveOptions, type DeckOptions } from './options.ts'
import { answer, preview, State, type Rating, type Sched } from './scheduler.ts'
import { dayEnd, dayStart } from './time.ts'

/** Learning cards due within this window are shown early when nothing else is left, as in Anki. */
export const LEARN_AHEAD_MS = 20 * 60_000

export type Counts = { new: number; learn: number; review: number }
export type StudyChoice = { id: string; text: string; correct: boolean }

type CardRow = {
  id: number
  note_id: number
  deck_id: number
  ord: number
  front: string
  back: string
  state: number
  due: number
  interval: number
  reps: number
  lapses: number
  sched: string
  suspended: number
  leech: number
  buried_until: number
}

const marks = (ids: number[]) => ids.map(() => '?').join(',')
const ACTIVE = 'suspended = 0 AND buried_until <= ?'

function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseDistractors(raw: string | undefined): string[] {
  if (!raw?.trim()) return []
  const trimmed = raw.trim()
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) return parsed.map((v) => String(v).trim()).filter(Boolean)
    } catch {
      // fall through to line splitting
    }
  }
  return trimmed
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

async function buildChoices(db: DB, row: CardRow, noteType: string, fieldsJson: string): Promise<StudyChoice[]> {
  let fields: Record<string, string> = {}
  try {
    fields = JSON.parse(fieldsJson) as Record<string, string>
  } catch {
    fields = {}
  }

  let correctText = ''
  if (noteType === 'cloze') {
    const matches = [...(fields.Text ?? '').matchAll(/\{\{c(\d+)::([\s\S]*?)(?:::[\s\S]*?)?\}\}/g)]
      .filter((m) => Number(m[1]) === row.ord + 1)
      .map((m) => m[2].trim())
    correctText = matches.join(' / ') || plainText(row.back)
  } else {
    correctText = fields.Back?.trim() || plainText(row.back)
  }
  if (!correctText || correctText.length > 360) return []

  const seen = new Set<string>([correctText.toLowerCase()])
  const distractors: string[] = []
  const pushOption = (candidate: string) => {
    const clean = candidate.replace(/\s+/g, ' ').trim()
    if (!clean || clean.length > 360) return
    const key = clean.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    distractors.push(clean)
  }

  for (const d of parseDistractors(fields.Distractors)) {
    pushOption(d)
    if (distractors.length >= 3) break
  }

  if (distractors.length < 3) {
    const siblings = await db.all<{ back: string }>(
      'SELECT back FROM cards WHERE deck_id = ? AND note_id != ? AND suspended = 0 ORDER BY id DESC LIMIT 40',
      row.deck_id,
      row.note_id,
    )
    for (const s of shuffle(siblings)) {
      pushOption(plainText(s.back))
      if (distractors.length >= 3) break
    }
  }

  if (distractors.length < 3) {
    const others = await db.all<{ back: string }>(
      'SELECT back FROM cards WHERE deck_id != ? AND note_id != ? AND suspended = 0 ORDER BY id DESC LIMIT 40',
      row.deck_id,
      row.note_id,
    )
    for (const o of shuffle(others)) {
      pushOption(plainText(o.back))
      if (distractors.length >= 3) break
    }
  }

  if (distractors.length === 0) return []
  return shuffle([
    { text: correctText, correct: true },
    ...distractors.slice(0, 3).map((text) => ({ text, correct: false })),
  ]).map((c, idx) => ({ id: String(idx), ...c }))
}

async function doneToday(db: DB, ids: number[], prevState: number, now: number): Promise<number> {
  const row = (await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM revlog r JOIN cards c ON c.id = r.card_id WHERE r.imported = 0 AND r.review_at >= ? AND r.prev_state = ? AND c.deck_id IN (${marks(ids)})`,
    dayStart(now),
    prevState,
    ...ids,
  ))!
  return row.n
}

async function remaining(db: DB, ids: number[], o: DeckOptions, now: number) {
  const [doneNew, doneRev] = await Promise.all([doneToday(db, ids, State.New, now), doneToday(db, ids, State.Review, now)])
  return {
    newLeft: Math.max(0, o.newPerDay - doneNew),
    reviewLeft: Math.max(0, o.maxReviewsPerDay - doneRev),
  }
}

/** The three numbers Anki shows for a deck: new, learning and to review, after daily limits. */
export async function counts(db: DB, deckId: number, now = Date.now()): Promise<Counts> {
  const ids = await subtreeIds(db, deckId)
  const { options } = await resolveOptions(db, deckId)
  const { newLeft, reviewLeft } = await remaining(db, ids, options, now)
  const end = dayEnd(now)
  const n = async (sql: string, ...args: number[]) =>
    (await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM cards WHERE deck_id IN (${marks(ids)}) AND ${ACTIVE} AND ${sql}`, ...ids, now, ...args))!.n
  const [newN, learnN, reviewN] = await Promise.all([n('state = 0'), n('state IN (1, 3) AND due < ?', end), n('state = 2 AND due < ?', end)])
  return {
    new: Math.min(newLeft, newN),
    learn: learnN,
    review: Math.min(reviewLeft, reviewN),
  }
}

export type StudyCard = {
  id: number
  noteId: number
  deckId: number
  deckName: string
  type: string
  front: string
  back: string
  css: string | null
  source: string
  tags: string
  state: number
  leech: boolean
  intervals: Record<Rating, string>
  kind: 'new' | 'learn' | 'review'
  /** Multiple-choice options (shuffled), when available. */
  choices: StudyChoice[]
  /** Where in a book this card came from. Shown only with the answer. */
  origin: { bookId: number | null; ord: number; start: number; passage: string; explanation: string } | null
}

export type Next = { card: StudyCard | null; counts: Counts; nextLearnAt: number | null }

async function pick(db: DB, ids: number[], o: DeckOptions, now: number): Promise<CardRow | undefined> {
  const where = `deck_id IN (${marks(ids)}) AND ${ACTIVE}`
  const one = (sql: string, ...args: number[]) => db.get<CardRow>(`SELECT * FROM cards WHERE ${where} AND ${sql} LIMIT 1`, ...ids, now, ...args)
  const { newLeft, reviewLeft } = await remaining(db, ids, o, now)
  return (
    (await one('state IN (1, 3) AND due <= ? ORDER BY due', now)) ??
    (reviewLeft > 0 ? await one('state = 2 AND due < ? ORDER BY due, id', dayEnd(now)) : undefined) ??
    (newLeft > 0 ? await one(`state = 0 ORDER BY ${o.newOrder === 'random' ? 'RANDOM()' : 'position, id'}`) : undefined) ??
    (await one('state IN (1, 3) AND due <= ? ORDER BY due', now + LEARN_AHEAD_MS))
  )
}

export async function next(db: DB, deckId: number, now = Date.now()): Promise<Next> {
  const ids = await subtreeIds(db, deckId)
  const { options } = await resolveOptions(db, deckId)
  const row = await pick(db, ids, options, now)
  const c = await counts(db, deckId, now)
  if (!row) {
    const later = (await db.get<{ due: number | null }>(
      `SELECT MIN(due) AS due FROM cards WHERE deck_id IN (${marks(ids)}) AND ${ACTIVE} AND state IN (1, 3) AND due < ?`,
      ...ids,
      now,
      dayEnd(now),
    ))!
    return { card: null, counts: c, nextLearnAt: later.due }
  }
  return { card: await toStudyCard(db, row, now), counts: c, nextLearnAt: null }
}

async function toStudyCard(db: DB, row: CardRow, now: number): Promise<StudyCard> {
  const note = (await db.get<{ type: string; fields: string; source: string; tags: string; css: string | null }>('SELECT type, fields, source, tags, css FROM notes WHERE id = ?', row.note_id))!
  const { options } = await resolveOptions(db, row.deck_id)
  const p = await preview(options, JSON.parse(row.sched) as Sched, now)
  const [deckName, origin, choices] = await Promise.all([
    fullName(db, row.deck_id),
    db.get<NonNullable<StudyCard['origin']>>('SELECT book_id AS "bookId", section_ord AS ord, start, passage, explanation FROM note_sources WHERE note_id = ?', row.note_id),
    buildChoices(db, row, note.type, note.fields),
  ])
  return {
    id: row.id,
    noteId: row.note_id,
    deckId: row.deck_id,
    deckName,
    type: note.type,
    front: row.front,
    back: row.back,
    css: note.css,
    source: note.source,
    tags: note.tags,
    state: row.state,
    leech: !!row.leech,
    intervals: { 1: p[1].label, 2: p[2].label, 3: p[3].label, 4: p[4].label },
    kind: row.state === State.New ? 'new' : row.state === State.Review ? 'review' : 'learn',
    choices,
    origin: origin ?? null,
  }
}

type Snapshot = Pick<CardRow, 'sched' | 'state' | 'due' | 'interval' | 'reps' | 'lapses' | 'suspended' | 'leech'> & { buried: number[] }

export async function answerCard(db: DB, cardId: number, rating: Rating, now = Date.now(), durationMs = 0) {
  if (![1, 2, 3, 4].includes(rating)) throw new Error('Rating must be 1 to 4.')
  const row = await db.get<CardRow>('SELECT * FROM cards WHERE id = ?', cardId)
  if (!row) throw new Error('That card no longer exists.')
  const { options } = await resolveOptions(db, row.deck_id)
  const after = await answer(options, JSON.parse(row.sched) as Sched, rating, now)
  const lapsed = rating === 1 && row.state === State.Review
  // Like Anki: flag at the threshold, then again every half-threshold lapses after it.
  const step = Math.max(1, Math.ceil(options.leechThreshold / 2))
  const leech = lapsed && after.lapses >= options.leechThreshold && (after.lapses - options.leechThreshold) % step === 0
  const suspend = leech && options.leechAction === 'suspend'
  const end = dayEnd(now)

  return tx(db, async (db) => {
    const siblingStates = [options.buryNewSiblings ? State.New : -1, options.buryReviewSiblings ? State.Review : -1]
    const siblings = await db.all<{ id: number }>(
      'SELECT id FROM cards WHERE note_id = ? AND id != ? AND suspended = 0 AND buried_until <= ? AND state IN (?, ?)',
      row.note_id,
      row.id,
      now,
      ...siblingStates,
    )
    for (const s of siblings) await db.run('UPDATE cards SET buried_until = ? WHERE id = ?', end, s.id)

    const snapshot: Snapshot = { sched: row.sched, state: row.state, due: row.due, interval: row.interval, reps: row.reps, lapses: row.lapses, suspended: row.suspended, leech: row.leech, buried: siblings.map((s) => s.id) }
    await db.run(
      'UPDATE cards SET sched = ?, state = ?, due = ?, interval = ?, reps = ?, lapses = ?, suspended = ?, leech = ? WHERE id = ?',
      JSON.stringify(after),
      after.state,
      new Date(after.dueAt).getTime(),
      after.scheduledDays,
      after.reps,
      after.lapses,
      suspend ? 1 : row.suspended,
      leech ? 1 : row.leech,
      row.id,
    )
    if (leech) await addTag(db, row.note_id, 'leech')
    await db.run(
      'INSERT INTO revlog(card_id, rating, prev_state, prev, review_at, duration_ms, new_interval) VALUES(?,?,?,?,?,?,?)',
      row.id,
      rating,
      row.state,
      JSON.stringify(snapshot),
      now,
      Math.min(durationMs, 60_000 * 10),
      after.scheduledDays,
    )
    return { leech, suspended: suspend, dueAt: new Date(after.dueAt).getTime() }
  })
}

/** Take back the most recent answer. Returns the card it restored, or null if there is nothing to undo. */
export async function undo(db: DB): Promise<{ cardId: number; deckId: number } | null> {
  const last = await db.get<{ id: number; card_id: number; prev: string }>('SELECT id, card_id, prev FROM revlog WHERE imported = 0 AND prev IS NOT NULL ORDER BY id DESC LIMIT 1')
  if (!last) return null
  const s = JSON.parse(last.prev) as Snapshot
  return tx(db, async (db) => {
    await db.run(
      'UPDATE cards SET sched = ?, state = ?, due = ?, interval = ?, reps = ?, lapses = ?, suspended = ?, leech = ? WHERE id = ?',
      s.sched,
      s.state,
      s.due,
      s.interval,
      s.reps,
      s.lapses,
      s.suspended,
      s.leech,
      last.card_id,
    )
    for (const id of s.buried ?? []) await db.run('UPDATE cards SET buried_until = 0 WHERE id = ?', id)
    await db.run('DELETE FROM revlog WHERE id = ?', last.id)
    const card = (await db.get<{ deck_id: number }>('SELECT deck_id FROM cards WHERE id = ?', last.card_id))!
    return { cardId: last.card_id, deckId: card.deck_id }
  })
}

export async function addTag(db: DB, noteId: number, tag: string): Promise<void> {
  const note = await db.get<{ tags: string }>('SELECT tags FROM notes WHERE id = ?', noteId)
  if (!note) return
  const tags = note.tags.split(' ').filter(Boolean)
  if (!tags.includes(tag)) await db.run('UPDATE notes SET tags = ? WHERE id = ?', [...tags, tag].join(' '), noteId)
}

export type BulkAction = 'suspend' | 'unsuspend' | 'bury' | 'unbury' | 'forget' | 'delete' | 'move'

/** Apply one action to many cards. `forget` returns them to new. */
export async function bulk(db: DB, ids: number[], action: BulkAction, opts: { deckId?: number; resetSched?: (id: number) => string } = {}, now = Date.now()): Promise<number> {
  if (!ids.length) return 0
  const m = marks(ids)
  return tx(db, async (db) => {
    switch (action) {
      case 'suspend':
        return (await db.run(`UPDATE cards SET suspended = 1 WHERE id IN (${m})`, ...ids)).changes
      case 'unsuspend':
        return (await db.run(`UPDATE cards SET suspended = 0 WHERE id IN (${m})`, ...ids)).changes
      case 'bury':
        return (await db.run(`UPDATE cards SET buried_until = ? WHERE id IN (${m})`, dayEnd(now), ...ids)).changes
      case 'unbury':
        return (await db.run(`UPDATE cards SET buried_until = 0 WHERE id IN (${m})`, ...ids)).changes
      case 'move': {
        if (!opts.deckId || !(await db.get('SELECT 1 FROM decks WHERE id = ?', opts.deckId))) throw new Error('Choose a deck to move the cards to.')
        return (await db.run(`UPDATE cards SET deck_id = ? WHERE id IN (${m})`, opts.deckId, ...ids)).changes
      }
      case 'forget': {
        if (!opts.resetSched) throw new Error('Missing scheduler.')
        for (const id of ids)
          await db.run('UPDATE cards SET sched = ?, state = 0, due = ?, interval = 0, reps = 0, lapses = 0, leech = 0, buried_until = 0 WHERE id = ?', opts.resetSched(id), now, id)
        return ids.length
      }
      case 'delete': {
        const notes = await db.all<{ note_id: number }>(`SELECT DISTINCT note_id FROM cards WHERE id IN (${m})`, ...ids)
        const n = (await db.run(`DELETE FROM cards WHERE id IN (${m})`, ...ids)).changes
        for (const note of notes) if (!(await db.get('SELECT 1 FROM cards WHERE note_id = ? LIMIT 1', note.note_id))) await db.run('DELETE FROM notes WHERE id = ?', note.note_id)
        return n
      }
    }
  })
}
