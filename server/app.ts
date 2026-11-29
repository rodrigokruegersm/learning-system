import { Hono } from 'hono'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join, normalize } from 'node:path'
import type { DB } from './db.ts'
import { getMeta, setMeta } from './db.ts'
import { createDeck, deckTree, deleteDeck, fullName, getDeck, renameDeck, saveOptions, subtreeIds } from './decks.ts'
import { resolveOptions } from './options.ts'
import { createNote, updateCardSides, updateNote, type NoteFields, type NoteType } from './notes.ts'
import { answerCard, bulk, counts, next, undo, type BulkAction } from './study.ts'
import { browse } from './browse.ts'
import { stats } from './stats.ts'
import { findAnkiProfiles, importAnki } from './anki-import.ts'
import { newSched, type Rating } from './scheduler.ts'
import { dayStart, DAY_MS } from './time.ts'

export type AppConfig = { db: DB; mediaDir: string; distDir?: string; ankiBase?: string }

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json',
}

function file(path: string): Response | null {
  if (!existsSync(path) || !statSync(path).isFile()) return null
  return new Response(readFileSync(path), { headers: { 'content-type': MIME[extname(path).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'max-age=3600' } })
}

class Problem extends Error {}

function id(raw: string | undefined): number {
  const n = Number(raw)
  if (!Number.isInteger(n) || n <= 0) throw new Problem('That address is not valid.')
  return n
}

export function createApp(cfg: AppConfig) {
  const { db } = cfg
  const app = new Hono()

  app.onError((err, c) => {
    const known = err instanceof Problem || !(err instanceof TypeError || err instanceof ReferenceError || err instanceof SyntaxError)
    if (!known) console.error(err)
    return c.json({ error: known ? err.message : 'Something went wrong on the server. The details are in its log.' }, known ? 400 : 500)
  })

  const deckOrFail = (deckId: number) => {
    const deck = getDeck(db, deckId)
    if (!deck) throw new Problem('That deck does not exist.')
    return deck
  }

  // ---- decks ----
  app.get('/api/decks', (c) => {
    const now = Date.now()
    const tree = deckTree(db)
    const totals = new Map<number, number>()
    for (const r of db.prepare('SELECT deck_id, COUNT(*) AS n FROM cards GROUP BY deck_id').all() as { deck_id: number; n: number }[]) totals.set(r.deck_id, r.n)
    const decks = tree.map((d) => ({
      id: d.id,
      name: d.name,
      depth: d.depth,
      parentId: d.parent_id,
      origin: d.origin,
      counts: counts(db, d.id, now),
      total: subtreeIds(db, d.id, tree).reduce((a, x) => a + (totals.get(x) ?? 0), 0),
    }))
    const t = db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(duration_ms), 0) AS ms FROM revlog WHERE imported = 0 AND review_at >= ?').get(dayStart(now)) as { n: number; ms: number }
    return c.json({ decks, studied: { cards: t.n, seconds: Math.round(t.ms / 1000) } })
  })

  app.post('/api/decks', async (c) => {
    const body = (await c.req.json()) as { name?: string; parentId?: number | null }
    const newId = createDeck(db, body.name ?? '', body.parentId ?? null)
    return c.json({ id: newId })
  })

  app.get('/api/decks/:id', (c) => {
    const deck = deckOrFail(id(c.req.param('id')))
    const { options, ownerId } = resolveOptions(db, deck.id)
    const ids = subtreeIds(db, deck.id)
    const total = (db.prepare(`SELECT COUNT(*) AS n FROM cards WHERE deck_id IN (${ids.map(() => '?').join(',')})`).get(...ids) as { n: number }).n
    return c.json({
      deck: { id: deck.id, name: deck.name, fullName: fullName(db, deck.id), parentId: deck.parent_id, origin: deck.origin, subDecks: ids.length - 1 },
      counts: counts(db, deck.id),
      total,
      options,
      optionsOwner: ownerId && ownerId !== deck.id ? { id: ownerId, name: fullName(db, ownerId) } : null,
    })
  })

  app.patch('/api/decks/:id', async (c) => {
    const deck = deckOrFail(id(c.req.param('id')))
    const body = (await c.req.json()) as { name?: string; options?: Record<string, unknown> }
    if (body.name !== undefined) renameDeck(db, deck.id, body.name)
    const options = body.options ? saveOptions(db, deck.id, body.options) : resolveOptions(db, deck.id).options
    return c.json({ options })
  })

  app.delete('/api/decks/:id', (c) => c.json({ deletedCards: deleteDeck(db, deckOrFail(id(c.req.param('id'))).id) }))

  // ---- study ----
  app.get('/api/study/:deckId/next', async (c) => c.json(await next(db, deckOrFail(id(c.req.param('deckId'))).id)))

  app.post('/api/study/answer', async (c) => {
    const body = (await c.req.json()) as { cardId: number; rating: number; durationMs?: number }
    return c.json(await answerCard(db, id(String(body.cardId)), body.rating as Rating, Date.now(), Math.max(0, Number(body.durationMs) || 0)))
  })

  app.post('/api/study/undo', (c) => c.json({ undone: undo(db) }))

  // ---- notes and cards ----
  app.post('/api/notes', async (c) => {
    const body = (await c.req.json()) as { type: NoteType; deckId: number; fields: NoteFields; source?: string; tags?: string }
    return c.json(await createNote(db, body))
  })

  app.get('/api/notes/:id', (c) => {
    const noteId = id(c.req.param('id'))
    const note = db.prepare('SELECT id, type, fields, source, tags FROM notes WHERE id = ?').get(noteId) as { id: number; type: string; fields: string; source: string; tags: string } | undefined
    if (!note) throw new Problem('That card no longer exists.')
    const cards = db.prepare('SELECT id, deck_id, front, back, state, suspended FROM cards WHERE note_id = ? ORDER BY ord').all(noteId) as { id: number; deck_id: number; front: string; back: string }[]
    return c.json({ ...note, fields: JSON.parse(note.fields), deckId: cards[0]?.deck_id ?? null, cards })
  })

  app.patch('/api/notes/:id', async (c) => {
    const body = (await c.req.json()) as { fields?: NoteFields; source?: string; tags?: string; deckId?: number }
    await updateNote(db, id(c.req.param('id')), body)
    return c.json({ ok: true })
  })

  app.patch('/api/cards/:id', async (c) => {
    const body = (await c.req.json()) as { front?: string; back?: string }
    updateCardSides(db, id(c.req.param('id')), body.front ?? '', body.back ?? '')
    return c.json({ ok: true })
  })

  app.get('/api/browse', (c) => {
    const limit = Math.min(500, Math.max(1, Number(c.req.query('limit')) || 200))
    return c.json(browse(db, c.req.query('q') ?? '', limit, Math.max(0, Number(c.req.query('offset')) || 0)))
  })

  app.post('/api/cards/bulk', async (c) => {
    const body = (await c.req.json()) as { ids: number[]; action: BulkAction; deckId?: number }
    const ids = (body.ids ?? []).map((x) => id(String(x)))
    const fresh = new Map<number, string>()
    if (body.action === 'forget') {
      for (const cardId of ids) {
        const card = db.prepare('SELECT deck_id FROM cards WHERE id = ?').get(cardId) as { deck_id: number } | undefined
        if (card) fresh.set(cardId, JSON.stringify(await newSched(resolveOptions(db, card.deck_id).options, Date.now())))
      }
    }
    return c.json({ changed: bulk(db, ids, body.action, { deckId: body.deckId, resetSched: (cardId) => fresh.get(cardId) as string }) })
  })

  // ---- stats and today ----
  app.get('/api/stats', (c) => {
    const raw = c.req.query('deck')
    const deckId = raw ? deckOrFail(id(raw)).id : null
    return c.json(stats(db, deckId, deckId ? resolveOptions(db, deckId).options.desiredRetention : null))
  })

  app.get('/api/today', (c) => {
    const now = Date.now()
    const top = deckTree(db).filter((d) => d.depth === 0)
    const per = top.map((d) => ({ id: d.id, name: d.name, counts: counts(db, d.id, now) }))
    const total = per.reduce((a, d) => ({ new: a.new + d.counts.new, learn: a.learn + d.counts.learn, review: a.review + d.counts.review }), { new: 0, learn: 0, review: 0 })
    const pace = db.prepare('SELECT AVG(duration_ms) AS ms FROM revlog WHERE imported = 0 AND duration_ms > 0 AND review_at >= ?').get(now - 30 * DAY_MS) as { ms: number | null }
    const secondsPerCard = pace.ms ? Math.min(60, Math.max(5, pace.ms / 1000)) : 20
    const cards = total.new + total.learn + total.review
    const days = db.prepare('SELECT DISTINCT review_at FROM revlog WHERE imported = 0 AND review_at >= ?').all(dayStart(now) - 6 * DAY_MS) as { review_at: number }[]
    return c.json({
      decks: per.filter((d) => d.counts.new + d.counts.learn + d.counts.review > 0),
      total,
      minutes: Math.max(1, Math.round((cards * secondsPerCard) / 60)),
      studiedDays: new Set(days.map((r) => dayStart(r.review_at))).size,
      hasDecks: top.length > 0,
    })
  })

  // ---- Anki ----
  app.get('/api/anki', (c) => c.json({ profiles: findAnkiProfiles(cfg.ankiBase).map((p) => p.profile), lastImport: getMeta(db, 'anki_import') }))

  app.post('/api/anki/import', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { profile?: string }
    const profiles = findAnkiProfiles(cfg.ankiBase)
    const loc = profiles.find((p) => p.profile === body.profile) ?? profiles[0]
    if (!loc) throw new Problem('Anki was not found on this Mac.')
    const summary = await importAnki(db, loc, cfg.mediaDir)
    setMeta(db, 'anki_import', JSON.stringify({ at: Date.now(), profile: loc.profile, ...summary }))
    return c.json(summary)
  })

  // ---- files ----
  app.get('/media/:file', (c) => file(join(cfg.mediaDir, basename(c.req.param('file')))) ?? c.notFound())

  if (cfg.distDir) {
    const dist = cfg.distDir
    app.get('*', (c) => {
      const path = normalize(join(dist, new URL(c.req.url).pathname))
      if (!path.startsWith(dist)) return c.notFound()
      return file(path) ?? file(join(dist, 'index.html')) ?? c.notFound()
    })
  }

  return app
}
