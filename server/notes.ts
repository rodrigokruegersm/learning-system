import type { DB } from './db.ts'
import { tx } from './db.ts'
import { resolveOptions } from './options.ts'
import { newSched } from './scheduler.ts'

export type NoteType = 'basic' | 'cloze' | 'case' | 'typein' | 'image' | 'anki'
export type NoteFields = Record<string, string>
export type NoteInput = { type: NoteType; deckId: number; fields: NoteFields; source?: string; tags?: string }

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Plain text typed by the user, made safe to show as HTML. */
export function textToHtml(s: string): string {
  return escapeHtml(s.trim()).replace(/\r?\n/g, '<br>')
}

const CLOZE = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g

export function clozeNumbers(text: string): number[] {
  const nums = new Set<number>()
  for (const m of text.matchAll(CLOZE)) nums.add(Number(m[1]))
  return [...nums].sort((a, b) => a - b)
}

/** Render one cloze card. `text` is already HTML. */
export function renderCloze(text: string, n: number, side: 'front' | 'back'): string {
  return text.replace(CLOZE, (_all, num: string, answer: string, hint?: string) => {
    if (Number(num) !== n) return answer
    if (side === 'front') return `<span class="cloze">[${hint ? hint : '...'}]</span>`
    return `<span class="cloze">${answer}</span>`
  })
}

export type Rendered = { ord: number; front: string; back: string }

/** Turn a note's fields into the cards it produces. */
export function renderNote(type: NoteType, fields: NoteFields): Rendered[] {
  if (type === 'cloze') {
    const text = textToHtml(fields.Text ?? '')
    const extra = fields.Extra?.trim() ? `<div class="extra">${textToHtml(fields.Extra)}</div>` : ''
    return clozeNumbers(text).map((n) => ({ ord: n - 1, front: renderCloze(text, n, 'front'), back: renderCloze(text, n, 'back') + extra }))
  }
  if (type === 'anki') throw new Error('Imported cards are edited one side at a time.')
  const front = textToHtml(fields.Front ?? '')
  const back = textToHtml(fields.Back ?? '')
  // A picture card: the file name comes from the app, never from what was typed.
  const image = type === 'image' && /^[\w.-]+$/.test(fields.Image ?? '') ? `<img src="/media/${fields.Image}" alt=""><br>` : ''
  return front ? [{ ord: 0, front: image + front, back }] : []
}

export function validateNote(input: NoteInput): string | null {
  if (!['basic', 'cloze', 'case', 'typein', 'image'].includes(input.type)) return 'Unknown card type.'
  if (input.type === 'cloze') {
    if (!clozeNumbers(input.fields.Text ?? '').length) return 'A cloze card needs at least one deletion, like {{c1::this}}.'
    return null
  }
  if (!input.fields.Front?.trim()) return 'The front is empty.'
  if (!input.fields.Back?.trim()) return 'The back is empty.'
  return null
}

export async function createNote(db: DB, input: NoteInput, now = Date.now()): Promise<{ noteId: number; cardIds: number[] }> {
  const problem = validateNote(input)
  if (problem) throw new Error(problem)
  const deck = db.prepare('SELECT id FROM decks WHERE id = ?').get(input.deckId)
  if (!deck) throw new Error('That deck does not exist.')
  const rendered = renderNote(input.type, input.fields)
  const { options } = resolveOptions(db, input.deckId)
  const scheds = await Promise.all(rendered.map(() => newSched(options, now)))
  return tx(db, () => {
    const note = db
      .prepare('INSERT INTO notes(type, fields, source, tags, created_at, updated_at) VALUES(?,?,?,?,?,?)')
      .run(input.type, JSON.stringify(input.fields), input.source?.trim() ?? '', normalizeTags(input.tags), now, now)
    const noteId = Number(note.lastInsertRowid)
    const base = nextPosition(db)
    const cardIds = rendered.map((r, i) => insertCard(db, { noteId, deckId: input.deckId, r, sched: scheds[i], position: base + i, now }))
    return { noteId, cardIds }
  })
}

export async function updateNote(db: DB, noteId: number, patch: { fields?: NoteFields; source?: string; tags?: string; deckId?: number }, now = Date.now()) {
  const note = db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId) as { id: number; type: NoteType; fields: string } | undefined
  if (!note) throw new Error('That card no longer exists.')
  const fields = patch.fields ?? (JSON.parse(note.fields) as NoteFields)
  const cards = db.prepare('SELECT id, ord, deck_id FROM cards WHERE note_id = ? ORDER BY ord').all(noteId) as { id: number; ord: number; deck_id: number }[]
  const deckId = patch.deckId ?? cards[0]?.deck_id
  if (note.type === 'anki') {
    // An imported note keeps its own layout; its cards are edited one at a time (see updateCardSides).
    tx(db, () => finishUpdate(db, noteId, JSON.parse(note.fields) as NoteFields, patch, deckId, now))
    return
  }
  const problem = validateNote({ type: note.type, deckId: deckId ?? 0, fields })
  if (problem) throw new Error(problem)
  const rendered = renderNote(note.type, fields)
  const fresh = rendered.filter((r) => !cards.some((c) => c.ord === r.ord))
  const { options } = resolveOptions(db, deckId ?? 0)
  const scheds = await Promise.all(fresh.map(() => newSched(options, now)))
  tx(db, () => {
    for (const r of rendered) {
      const existing = cards.find((c) => c.ord === r.ord)
      if (existing) db.prepare('UPDATE cards SET front = ?, back = ? WHERE id = ?').run(r.front, r.back, existing.id)
    }
    const base = nextPosition(db)
    fresh.forEach((r, i) => insertCard(db, { noteId, deckId: deckId!, r, sched: scheds[i], position: base + i, now }))
    for (const c of cards) if (!rendered.some((r) => r.ord === c.ord)) db.prepare('DELETE FROM cards WHERE id = ?').run(c.id)
    finishUpdate(db, noteId, fields, patch, deckId, now)
  })
}

function finishUpdate(db: DB, noteId: number, fields: NoteFields, patch: { source?: string; tags?: string; deckId?: number }, deckId: number | undefined, now: number) {
  db.prepare('UPDATE notes SET fields = ?, source = COALESCE(?, source), tags = COALESCE(?, tags), updated_at = ? WHERE id = ?').run(
    JSON.stringify(fields),
    patch.source === undefined ? null : patch.source.trim(),
    patch.tags === undefined ? null : normalizeTags(patch.tags),
    now,
    noteId,
  )
  if (patch.deckId !== undefined && deckId) db.prepare('UPDATE cards SET deck_id = ? WHERE note_id = ?').run(deckId, noteId)
}

export function normalizeTags(tags?: string): string {
  return (tags ?? '').split(/[\s,]+/).filter(Boolean).join(' ')
}

function nextPosition(db: DB): number {
  const row = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM cards').get() as { p: number }
  return row.p
}

function insertCard(db: DB, a: { noteId: number; deckId: number; r: Rendered; sched: unknown; position: number; now: number }): number {
  const res = db
    .prepare('INSERT INTO cards(note_id, deck_id, ord, front, back, state, due, sched, position, created_at) VALUES(?,?,?,?,?,0,?,?,?,?)')
    .run(a.noteId, a.deckId, a.r.ord, a.r.front, a.r.back, a.now, JSON.stringify(a.sched), a.position, a.now)
  return Number(res.lastInsertRowid)
}

/** Edit the two sides of one card directly. Used for cards imported from Anki. */
export function updateCardSides(db: DB, cardId: number, front: string, back: string) {
  if (!front.trim()) throw new Error('The front is empty.')
  const res = db.prepare('UPDATE cards SET front = ?, back = ? WHERE id = ?').run(front, back, cardId)
  if (!res.changes) throw new Error('That card no longer exists.')
}
