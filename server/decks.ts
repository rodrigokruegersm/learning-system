import type { DB } from './db.ts'
import { tx } from './db.ts'
import { cleanOptions, resolveOptions, type DeckOptions } from './options.ts'

export type DeckRow = { id: number; name: string; parent_id: number | null; origin: string | null; options: string | null; created_at: number; goal: string }

export async function allDecks(db: DB): Promise<DeckRow[]> {
  return db.all<DeckRow>('SELECT * FROM decks ORDER BY LOWER(name), name')
}

export async function getDeck(db: DB, id: number): Promise<DeckRow | undefined> {
  return db.get<DeckRow>('SELECT * FROM decks WHERE id = ?', id)
}

/** The deck and every deck beneath it. */
export function subtreeIdsFrom(id: number, decks: DeckRow[]): number[] {
  const out = [id]
  for (let i = 0; i < out.length; i++) for (const d of decks) if (d.parent_id === out[i]) out.push(d.id)
  return out
}

export async function subtreeIds(db: DB, id: number, decks?: DeckRow[]): Promise<number[]> {
  return subtreeIdsFrom(id, decks ?? (await allDecks(db)))
}

export function fullNameFrom(id: number, decks: DeckRow[]): string {
  const parts: string[] = []
  let cur = decks.find((d) => d.id === id)
  for (let guard = 0; cur && guard < 50; guard++) {
    parts.unshift(cur.name)
    cur = cur.parent_id === null ? undefined : decks.find((d) => d.id === cur!.parent_id)
  }
  return parts.join(' \u203a ')
}

export async function fullName(db: DB, id: number, decks?: DeckRow[]): Promise<string> {
  return fullNameFrom(id, decks ?? (await allDecks(db)))
}

/** Decks in display order: each parent followed by its children, with a depth. */
export async function deckTree(db: DB): Promise<(DeckRow & { depth: number })[]> {
  const decks = await allDecks(db)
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

async function findSibling(db: DB, name: string, parentId: number | null, excludeId?: number): Promise<{ id: number } | undefined> {
  if (parentId === null) {
    return excludeId === undefined
      ? db.get<{ id: number }>('SELECT id FROM decks WHERE LOWER(name) = LOWER(?) AND parent_id IS NULL', name)
      : db.get<{ id: number }>('SELECT id FROM decks WHERE LOWER(name) = LOWER(?) AND parent_id IS NULL AND id != ?', name, excludeId)
  }
  return excludeId === undefined
    ? db.get<{ id: number }>('SELECT id FROM decks WHERE LOWER(name) = LOWER(?) AND parent_id = ?', name, parentId)
    : db.get<{ id: number }>('SELECT id FROM decks WHERE LOWER(name) = LOWER(?) AND parent_id = ? AND id != ?', name, parentId, excludeId)
}

export async function createDeck(db: DB, name: string, parentId: number | null = null, origin: string | null = null, now = Date.now()): Promise<number> {
  const clean = name.trim()
  if (!clean) throw new Error('Give the deck a name.')
  if (parentId !== null && !(await getDeck(db, parentId))) throw new Error('The parent deck does not exist.')
  const clash = await findSibling(db, clean, parentId)
  if (clash) throw new Error(`A deck called "${clean}" already exists here.`)
  return db.insert('INSERT INTO decks(name, parent_id, origin, created_at) VALUES(?,?,?,?)', clean, parentId, origin, now)
}

export async function renameDeck(db: DB, id: number, name: string): Promise<void> {
  const clean = name.trim()
  if (!clean) throw new Error('Give the deck a name.')
  const deck = await getDeck(db, id)
  if (!deck) throw new Error('That deck does not exist.')
  const clash = await findSibling(db, clean, deck.parent_id, id)
  if (clash) throw new Error(`A deck called "${clean}" already exists here.`)
  await db.run('UPDATE decks SET name = ? WHERE id = ?', clean, id)
}

/** Delete a deck, its sub-decks and all their cards. Returns how many cards went with it. */
export async function deleteDeck(db: DB, id: number): Promise<number> {
  const ids = await subtreeIds(db, id)
  const marks = ids.map(() => '?').join(',')
  return tx(db, async (db) => {
    const count = (await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM cards WHERE deck_id IN (${marks})`, ...ids))!.n
    const noteIds = await db.all<{ note_id: number }>(`SELECT DISTINCT note_id FROM cards WHERE deck_id IN (${marks})`, ...ids)
    await db.run(`DELETE FROM cards WHERE deck_id IN (${marks})`, ...ids)
    for (const n of noteIds) {
      const left = await db.get('SELECT 1 FROM cards WHERE note_id = ? LIMIT 1', n.note_id)
      if (!left) await db.run('DELETE FROM notes WHERE id = ?', n.note_id)
    }
    await db.run('DELETE FROM decks WHERE id = ?', id)
    return count
  })
}

/** Save options on the deck that owns them for this deck (itself, unless an ancestor already does). */
export async function saveOptions(db: DB, deckId: number, patch: Partial<DeckOptions>): Promise<DeckOptions> {
  const { options, ownerId } = await resolveOptions(db, deckId)
  const next = { ...options, ...cleanOptions(patch) }
  let target = ownerId
  if (target === null) {
    // No deck in this family has options yet: keep them on the top-level deck so sub-decks share them.
    let cur = await getDeck(db, deckId)
    while (cur && cur.parent_id !== null) cur = await getDeck(db, cur.parent_id)
    target = cur ? cur.id : deckId
  }
  await db.run('UPDATE decks SET options = ? WHERE id = ?', JSON.stringify(next), target)
  return next
}
