import type { DB } from './db.ts'
import { tx } from './db.ts'
import { fullName, subtreeIds } from './decks.ts'
import { resolveOptions, type DeckOptions } from './options.ts'
import { answer, preview, State, type Rating, type Sched } from './scheduler.ts'
import { dayEnd, dayStart } from './time.ts'

/** Learning cards due within this window are shown early when nothing else is left, as in Anki. */
export const LEARN_AHEAD_MS = 20 * 60_000

export type Counts = { new: number; learn: number; review: number }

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

function doneToday(db: DB, ids: number[], prevState: number, now: number): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM revlog r JOIN cards c ON c.id = r.card_id WHERE r.imported = 0 AND r.review_at >= ? AND r.prev_state = ? AND c.deck_id IN (${marks(ids)})`)
    .get(dayStart(now), prevState, ...ids) as { n: number }
  return row.n
}

function remaining(db: DB, ids: number[], o: DeckOptions, now: number) {
  return {
    newLeft: Math.max(0, o.newPerDay - doneToday(db, ids, State.New, now)),
    reviewLeft: Math.max(0, o.maxReviewsPerDay - doneToday(db, ids, State.Review, now)),
  }
}

/** The three numbers Anki shows for a deck: new, learning and to review, after daily limits. */
export function counts(db: DB, deckId: number, now = Date.now()): Counts {
  const ids = subtreeIds(db, deckId)
  const { options } = resolveOptions(db, deckId)
  const { newLeft, reviewLeft } = remaining(db, ids, options, now)
  const end = dayEnd(now)
  const n = (sql: string, ...args: number[]) => (db.prepare(`SELECT COUNT(*) AS n FROM cards WHERE deck_id IN (${marks(ids)}) AND ${ACTIVE} AND ${sql}`).get(...ids, now, ...args) as { n: number }).n
  return {
    new: Math.min(newLeft, n('state = 0')),
    learn: n('state IN (1, 3) AND due < ?', end),
    review: Math.min(reviewLeft, n('state = 2 AND due < ?', end)),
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
  /** Where in a book this card came from. Shown only with the answer. */
  origin: { bookId: number | null; ord: number; start: number; passage: string; explanation: string } | null
}

export type Next = { card: StudyCard | null; counts: Counts; nextLearnAt: number | null }

function pick(db: DB, ids: number[], o: DeckOptions, now: number): CardRow | undefined {
  const where = `deck_id IN (${marks(ids)}) AND ${ACTIVE}`
  const one = (sql: string, ...args: number[]) => db.prepare(`SELECT * FROM cards WHERE ${where} AND ${sql} LIMIT 1`).get(...ids, now, ...args) as CardRow | undefined
  const { newLeft, reviewLeft } = remaining(db, ids, o, now)
  return (
    one('state IN (1, 3) AND due <= ? ORDER BY due', now) ??
    (reviewLeft > 0 ? one('state = 2 AND due < ? ORDER BY due, id', dayEnd(now)) : undefined) ??
    (newLeft > 0 ? one(`state = 0 ORDER BY ${o.newOrder === 'random' ? 'RANDOM()' : 'position, id'}`) : undefined) ??
    one('state IN (1, 3) AND due <= ? ORDER BY due', now + LEARN_AHEAD_MS)
  )
}

export async function next(db: DB, deckId: number, now = Date.now()): Promise<Next> {
  const ids = subtreeIds(db, deckId)
  const { options } = resolveOptions(db, deckId)
  const row = pick(db, ids, options, now)
  const c = counts(db, deckId, now)
  if (!row) {
    const later = db.prepare(`SELECT MIN(due) AS due FROM cards WHERE deck_id IN (${marks(ids)}) AND ${ACTIVE} AND state IN (1, 3) AND due < ?`).get(...ids, now, dayEnd(now)) as { due: number | null }
    return { card: null, counts: c, nextLearnAt: later.due }
  }
  return { card: await toStudyCard(db, row, now), counts: c, nextLearnAt: null }
}

async function toStudyCard(db: DB, row: CardRow, now: number): Promise<StudyCard> {
  const note = db.prepare('SELECT type, source, tags, css FROM notes WHERE id = ?').get(row.note_id) as { type: string; source: string; tags: string; css: string | null }
  const { options } = resolveOptions(db, row.deck_id)
  const p = await preview(options, JSON.parse(row.sched) as Sched, now)
  return {
    id: row.id,
    noteId: row.note_id,
    deckId: row.deck_id,
    deckName: fullName(db, row.deck_id),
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
    origin: (db.prepare('SELECT book_id AS bookId, section_ord AS ord, start, passage, explanation FROM note_sources WHERE note_id = ?').get(row.note_id) as StudyCard['origin'] | undefined) ?? null,
  }
}

type Snapshot = Pick<CardRow, 'sched' | 'state' | 'due' | 'interval' | 'reps' | 'lapses' | 'suspended' | 'leech'> & { buried: number[] }

export async function answerCard(db: DB, cardId: number, rating: Rating, now = Date.now(), durationMs = 0) {
  if (![1, 2, 3, 4].includes(rating)) throw new Error('Rating must be 1 to 4.')
  const row = db.prepare('SELECT * FROM cards WHERE id = ?').get(cardId) as CardRow | undefined
  if (!row) throw new Error('That card no longer exists.')
  const { options } = resolveOptions(db, row.deck_id)
  const after = await answer(options, JSON.parse(row.sched) as Sched, rating, now)
  const lapsed = rating === 1 && row.state === State.Review
  // Like Anki: flag at the threshold, then again every half-threshold lapses after it.
  const step = Math.max(1, Math.ceil(options.leechThreshold / 2))
  const leech = lapsed && after.lapses >= options.leechThreshold && (after.lapses - options.leechThreshold) % step === 0
  const suspend = leech && options.leechAction === 'suspend'
  const end = dayEnd(now)

  return tx(db, () => {
    const siblingStates = [options.buryNewSiblings ? State.New : -1, options.buryReviewSiblings ? State.Review : -1]
    const siblings = db
      .prepare('SELECT id FROM cards WHERE note_id = ? AND id != ? AND suspended = 0 AND buried_until <= ? AND state IN (?, ?)')
      .all(row.note_id, row.id, now, ...siblingStates) as { id: number }[]
    for (const s of siblings) db.prepare('UPDATE cards SET buried_until = ? WHERE id = ?').run(end, s.id)

    const snapshot: Snapshot = { sched: row.sched, state: row.state, due: row.due, interval: row.interval, reps: row.reps, lapses: row.lapses, suspended: row.suspended, leech: row.leech, buried: siblings.map((s) => s.id) }
    db.prepare('UPDATE cards SET sched = ?, state = ?, due = ?, interval = ?, reps = ?, lapses = ?, suspended = ?, leech = ? WHERE id = ?').run(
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
    if (leech) addTag(db, row.note_id, 'leech')
    db.prepare('INSERT INTO revlog(card_id, rating, prev_state, prev, review_at, duration_ms, new_interval) VALUES(?,?,?,?,?,?,?)').run(row.id, rating, row.state, JSON.stringify(snapshot), now, Math.min(durationMs, 60_000 * 10), after.scheduledDays)
    return { leech, suspended: suspend, dueAt: new Date(after.dueAt).getTime() }
  })
}

/** Take back the most recent answer. Returns the card it restored, or null if there is nothing to undo. */
export function undo(db: DB): { cardId: number; deckId: number } | null {
  const last = db.prepare('SELECT id, card_id, prev FROM revlog WHERE imported = 0 AND prev IS NOT NULL ORDER BY id DESC LIMIT 1').get() as { id: number; card_id: number; prev: string } | undefined
  if (!last) return null
  const s = JSON.parse(last.prev) as Snapshot
  return tx(db, () => {
    db.prepare('UPDATE cards SET sched = ?, state = ?, due = ?, interval = ?, reps = ?, lapses = ?, suspended = ?, leech = ? WHERE id = ?').run(s.sched, s.state, s.due, s.interval, s.reps, s.lapses, s.suspended, s.leech, last.card_id)
    for (const id of s.buried ?? []) db.prepare('UPDATE cards SET buried_until = 0 WHERE id = ?').run(id)
    db.prepare('DELETE FROM revlog WHERE id = ?').run(last.id)
    const card = db.prepare('SELECT deck_id FROM cards WHERE id = ?').get(last.card_id) as { deck_id: number }
    return { cardId: last.card_id, deckId: card.deck_id }
  })
}

export function addTag(db: DB, noteId: number, tag: string) {
  const note = db.prepare('SELECT tags FROM notes WHERE id = ?').get(noteId) as { tags: string } | undefined
  if (!note) return
  const tags = note.tags.split(' ').filter(Boolean)
  if (!tags.includes(tag)) db.prepare('UPDATE notes SET tags = ? WHERE id = ?').run([...tags, tag].join(' '), noteId)
}

export type BulkAction = 'suspend' | 'unsuspend' | 'bury' | 'unbury' | 'forget' | 'delete' | 'move'

/** Apply one action to many cards. `forget` returns them to new. */
export function bulk(db: DB, ids: number[], action: BulkAction, opts: { deckId?: number; resetSched?: (id: number) => string } = {}, now = Date.now()): number {
  if (!ids.length) return 0
  const m = marks(ids)
  return tx(db, () => {
    switch (action) {
      case 'suspend':
        return Number(db.prepare(`UPDATE cards SET suspended = 1 WHERE id IN (${m})`).run(...ids).changes)
      case 'unsuspend':
        return Number(db.prepare(`UPDATE cards SET suspended = 0 WHERE id IN (${m})`).run(...ids).changes)
      case 'bury':
        return Number(db.prepare(`UPDATE cards SET buried_until = ? WHERE id IN (${m})`).run(dayEnd(now), ...ids).changes)
      case 'unbury':
        return Number(db.prepare(`UPDATE cards SET buried_until = 0 WHERE id IN (${m})`).run(...ids).changes)
      case 'move': {
        if (!opts.deckId || !db.prepare('SELECT 1 FROM decks WHERE id = ?').get(opts.deckId)) throw new Error('Choose a deck to move the cards to.')
        return Number(db.prepare(`UPDATE cards SET deck_id = ? WHERE id IN (${m})`).run(opts.deckId, ...ids).changes)
      }
      case 'forget': {
        if (!opts.resetSched) throw new Error('Missing scheduler.')
        for (const id of ids) db.prepare('UPDATE cards SET sched = ?, state = 0, due = ?, interval = 0, reps = 0, lapses = 0, leech = 0, buried_until = 0 WHERE id = ?').run(opts.resetSched(id), now, id)
        return ids.length
      }
      case 'delete': {
        const notes = db.prepare(`SELECT DISTINCT note_id FROM cards WHERE id IN (${m})`).all(...ids) as { note_id: number }[]
        const n = Number(db.prepare(`DELETE FROM cards WHERE id IN (${m})`).run(...ids).changes)
        for (const note of notes) if (!db.prepare('SELECT 1 FROM cards WHERE note_id = ? LIMIT 1').get(note.note_id)) db.prepare('DELETE FROM notes WHERE id = ?').run(note.note_id)
        return n
      }
    }
  })
}
