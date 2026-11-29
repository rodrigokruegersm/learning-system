import type { DB } from './db.ts'
import { tx } from './db.ts'
import { cleanOptions, resolveOptions, type DeckOptions } from './options.ts'

export type DeckRow = { id: number; name: string; parent_id: number | null; origin: string | null; options: string | null; created_at: number; goal: string }

export function allDecks(db: DB): DeckRow[] {
  return db.prepare('SELECT * FROM decks ORDER BY name COLLATE NOCASE').all() as DeckRow[]
}

export function getDeck(db: DB, id: number): DeckRow | undefined {
  return db.prepare('SELECT * FROM decks WHERE id = ?').get(id) as DeckRow | undefined
}

/** The deck and every deck beneath it. */
export function subtreeIds(db: DB, id: number, decks = allDecks(db)): number[] {
  const out = [id]
  for (let i = 0; i < out.length; i++) for (const d of decks) if (d.parent_id === out[i]) out.push(d.id)
  return out
}

export function fullName(db: DB, id: number, decks = allDecks(db)): string {
  const parts: string[] = []
  let cur = decks.find((d) => d.id === id)
  for (let guard = 0; cur && guard < 50; guard++) {
    parts.unshift(cur.name)
    cur = cur.parent_id === null ? undefined : decks.find((d) => d.id === cur!.parent_id)
  }
  return parts.join(' › ')
}

/** Decks in display order: each parent followed by its children, with a depth. */
export function deckTree(db: DB): (DeckRow & { depth: number })[] {
  const decks = allDecks(db)
  const out: (DeckRow & { depth: number })[] = []
  const walk = (parent: number | null, depth: number) => {
    for (const d of decks.filter((x) => x.parent_id === parent)) {
      out.push({ ...d, depth })
      walk(d.id, depth + 1)
    }
  }
  walk(null, 0)
  return out
}

export function createDeck(db: DB, name: string, parentId: number | null = null, origin: string | null = null, now = Date.now()): number {
  const clean = name.trim()
  if (!clean) throw new Error('Give the deck a name.')
  if (parentId !== null && !getDeck(db, parentId)) throw new Error('The parent deck does not exist.')
  const clash = db.prepare('SELECT id FROM decks WHERE name = ? COLLATE NOCASE AND parent_id IS ?').get(clean, parentId)
  if (clash) throw new Error(`A deck called "${clean}" already exists here.`)
  return Number(db.prepare('INSERT INTO decks(name, parent_id, origin, created_at) VALUES(?,?,?,?)').run(clean, parentId, origin, now).lastInsertRowid)
}

export function renameDeck(db: DB, id: number, name: string) {
  const clean = name.trim()
  if (!clean) throw new Error('Give the deck a name.')
  const deck = getDeck(db, id)
  if (!deck) throw new Error('That deck does not exist.')
  const clash = db.prepare('SELECT id FROM decks WHERE name = ? COLLATE NOCASE AND parent_id IS ? AND id != ?').get(clean, deck.parent_id, id)
  if (clash) throw new Error(`A deck called "${clean}" already exists here.`)
  db.prepare('UPDATE decks SET name = ? WHERE id = ?').run(clean, id)
}

/** Delete a deck, its sub-decks and all their cards. Returns how many cards went with it. */
export function deleteDeck(db: DB, id: number): number {
  const ids = subtreeIds(db, id)
  const marks = ids.map(() => '?').join(',')
  return tx(db, () => {
    const count = (db.prepare(`SELECT COUNT(*) AS n FROM cards WHERE deck_id IN (${marks})`).get(...ids) as { n: number }).n
    const noteIds = db.prepare(`SELECT DISTINCT note_id FROM cards WHERE deck_id IN (${marks})`).all(...ids) as { note_id: number }[]
    db.prepare(`DELETE FROM cards WHERE deck_id IN (${marks})`).run(...ids)
    for (const n of noteIds) {
      const left = db.prepare('SELECT 1 FROM cards WHERE note_id = ? LIMIT 1').get(n.note_id)
      if (!left) db.prepare('DELETE FROM notes WHERE id = ?').run(n.note_id)
    }
    db.prepare('DELETE FROM decks WHERE id = ?').run(id)
    return count
  })
}

/** Save options on the deck that owns them for this deck (itself, unless an ancestor already does). */
export function saveOptions(db: DB, deckId: number, patch: Partial<DeckOptions>): DeckOptions {
  const { options, ownerId } = resolveOptions(db, deckId)
  const next = { ...options, ...cleanOptions(patch) }
  let target = ownerId
  if (target === null) {
    // No deck in this family has options yet: keep them on the top-level deck so sub-decks share them.
    let cur = getDeck(db, deckId)
    while (cur && cur.parent_id !== null) cur = getDeck(db, cur.parent_id)
    target = cur ? cur.id : deckId
  }
  db.prepare('UPDATE decks SET options = ? WHERE id = ?').run(JSON.stringify(next), target)
  return next
}
