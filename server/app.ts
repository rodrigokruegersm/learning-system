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
import { bookDeck, deckBooks, listBooks, parseBook, saveBook, setDeckBooks } from './books.ts'
import { explain, finish, ideaView, learnState, lockGuess, nextIdea, skipIdea, suggestGrade, type ProposedCard } from './learn.ts'
import { addRow, answerCases, chooseStart, commit, deleteRow, findOrientation, openRow, orientationView, restart, startOrientation, updateRow, type StartInput } from './orient.ts'
import { addHighlight, addInk, askAi, deleteMark, failStale, getMark, retryJob, runJob, saved, sectionMarks, updateMark, type AiWhat } from './marks.ts'
import { addCards, check, finishInfo, propose, recallStates, skipCards, type CardInput, type CheckInput } from './recall.ts'
import { makeDraw, type Draw } from './draw.ts'
import { makeTutor, TutorError, type Tutor } from './tutor.ts'

export type AppConfig = { db: DB; mediaDir: string; distDir?: string; ankiBase?: string; tutor?: Tutor; draw?: Draw | null }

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
  return new Response(readFileSync(path), { headers: { ...(extname(path).toLowerCase() === '.svg' ? { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" } : {}), 'content-type': MIME[extname(path).toLowerCase()] ?? 'application/octet-stream', 'cache-control': extname(path) === '.html' ? 'no-cache' : 'max-age=3600' } })
}

class Problem extends Error {}

function id(raw: string | undefined): number {
  const n = Number(raw)
  if (!Number.isInteger(n) || n <= 0) throw new Problem('That address is not valid.')
  return n
}

export function createApp(cfg: AppConfig) {
  const { db } = cfg
  const tutor = cfg.tutor ?? makeTutor()
  const marks = { db, tutor, draw: cfg.draw === undefined ? makeDraw() : cfg.draw, dir: join(cfg.mediaDir, '..', 'visuals') }
  failStale(db)
  const app = new Hono()

  app.onError((err, c) => {
    const known = err instanceof Problem || err instanceof TutorError || !(err instanceof TypeError || err instanceof ReferenceError || err instanceof SyntaxError)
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
    const body = (await c.req.json()) as { name?: string; parentId?: number | null; goal?: string; bookIds?: number[] }
    const newId = createDeck(db, body.name ?? '', body.parentId ?? null)
    if (body.goal?.trim()) db.prepare('UPDATE decks SET goal = ? WHERE id = ?').run(body.goal.trim(), newId)
    if (body.bookIds?.length) setDeckBooks(db, newId, body.bookIds.map((x) => id(String(x))))
    return c.json({ id: newId })
  })

  app.get('/api/decks/:id', (c) => {
    const deck = deckOrFail(id(c.req.param('id')))
    const { options, ownerId } = resolveOptions(db, deck.id)
    const ids = subtreeIds(db, deck.id)
    const total = (db.prepare(`SELECT COUNT(*) AS n FROM cards WHERE deck_id IN (${ids.map(() => '?').join(',')})`).get(...ids) as { n: number }).n
    return c.json({
      deck: { id: deck.id, name: deck.name, fullName: fullName(db, deck.id), parentId: deck.parent_id, origin: deck.origin, subDecks: ids.length - 1, goal: deck.goal ?? '' },
      books: deckBooks(db, deck.id).map((b) => {
        const oid = findOrientation(db, deck.id, b.id)
        const step = oid ? (db.prepare('SELECT step FROM orientations WHERE id = ?').get(oid) as { step: string }).step : null
        return { id: b.id, title: b.title, author: b.author, sections: b.sections, at: Math.min(b.cursor_ord, b.sections), orientationId: oid, oriented: step === 'done' }
      }),
      learn: learnState(db, deck.id),
      counts: counts(db, deck.id),
      total,
      options,
      optionsOwner: ownerId && ownerId !== deck.id ? { id: ownerId, name: fullName(db, ownerId) } : null,
    })
  })

  app.patch('/api/decks/:id', async (c) => {
    const deck = deckOrFail(id(c.req.param('id')))
    const body = (await c.req.json()) as { name?: string; options?: Record<string, unknown>; goal?: string; bookIds?: number[] }
    if (body.name !== undefined) renameDeck(db, deck.id, body.name)
    if (body.goal !== undefined) db.prepare('UPDATE decks SET goal = ? WHERE id = ?').run(body.goal.trim(), deck.id)
    if (body.bookIds) setDeckBooks(db, deck.id, body.bookIds.map((x) => id(String(x))))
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

  app.post('/api/study/suggest', async (c) => {
    const body = (await c.req.json()) as { cardId: number; answer?: string }
    if (!body.answer?.trim()) throw new Problem('There is no typed answer to check.')
    return c.json(await suggestGrade(db, tutor, id(String(body.cardId)), body.answer))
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
      learn: top
        .map((d) => ({ id: d.id, name: d.name, ...learnState(db, d.id, now) }))
        // A book still being started is continued from its own row, not from two places.
        .filter((d) => {
          const steps = db.prepare('SELECT step FROM orientations WHERE deck_id = ?').all(d.id) as { step: string }[]
          return !steps.length || steps.some((s) => s.step === 'done')
        })
        .filter((d) => d.openIdeaId !== null || (d.hasMore && d.doneToday === 0))
        .map((d) => ({ id: d.id, name: d.name, inProgress: d.openIdeaId !== null })),
      books: listBooks(db),
      hasDecks: top.length > 0,
    })
  })

  // ---- library ----
  app.get('/api/tutor', (c) => c.json({ mode: tutor.mode, pictures: !!marks.draw }))

  app.get('/api/books', (c) => c.json({ books: listBooks(db) }))

  app.post('/api/books', async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    if (!bytes.length) throw new Problem('That file is empty.')
    if (bytes.length > 300 * 1024 * 1024) throw new Problem('That file is over 300 MB.')
    const parsed = await parseBook(c.req.query('name') ?? 'book', bytes)
    const bookId = saveBook(db, parsed)
    return c.json({ id: bookId, title: parsed.title, author: parsed.author, sections: parsed.sections.length })
  })

  const bookOrFail = (bookId: number) => {
    const book = db.prepare('SELECT id, title, author, format, chars FROM books WHERE id = ?').get(bookId) as { id: number; title: string; author: string; format: string; chars: number } | undefined
    if (!book) throw new Problem('That book is not in the library.')
    return book
  }

  app.get('/api/books/:id', (c) => {
    const book = bookOrFail(id(c.req.param('id')))
    const sections = db.prepare('SELECT ord, title, LENGTH(text) AS chars FROM sections WHERE book_id = ? ORDER BY ord').all(book.id) as { ord: number; title: string; chars: number }[]
    const decks = db.prepare('SELECT d.id, d.name FROM deck_books db JOIN decks d ON d.id = db.deck_id WHERE db.book_id = ? ORDER BY d.name').all(book.id)
    return c.json({ ...book, sections, decks, recalls: recallStates(db, book.id) })
  })

  app.get('/api/books/:id/sections/:ord', (c) => {
    const book = bookOrFail(id(c.req.param('id')))
    const ord = Number(c.req.param('ord'))
    const section = db.prepare('SELECT ord, title, text FROM sections WHERE book_id = ? AND ord = ?').get(book.id, ord) as { ord: number; title: string; text: string } | undefined
    if (!section) throw new Problem('That part of the book does not exist.')
    const last = (db.prepare('SELECT MAX(ord) AS n FROM sections WHERE book_id = ?').get(book.id) as { n: number }).n
    return c.json({ book: { id: book.id, title: book.title, author: book.author }, ...section, last })
  })

  app.post('/api/books/:id/open', (c) => c.json({ deckId: bookDeck(db, bookOrFail(id(c.req.param('id'))).id) }))

  app.patch('/api/books/:id', async (c) => {
    const book = bookOrFail(id(c.req.param('id')))
    const body = (await c.req.json()) as { title?: string; author?: string }
    const title = body.title === undefined ? book.title : body.title.trim()
    if (!title) throw new Problem('Give the book a title.')
    db.prepare('UPDATE books SET title = ?, author = ? WHERE id = ?').run(title, body.author === undefined ? book.author : body.author.trim(), book.id)
    return c.json({ ok: true })
  })

  app.delete('/api/books/:id', (c) => {
    const book = bookOrFail(id(c.req.param('id')))
    for (const m of db.prepare("SELECT id FROM marks WHERE book_id = ? AND file <> ''").all(book.id) as { id: number }[]) deleteMark(marks, m.id)
    db.prepare('DELETE FROM books WHERE id = ?').run(book.id)
    return c.json({ ok: true })
  })

  // ---- marks on the page ----
  app.get('/api/books/:id/sections/:ord/marks', (c) => c.json({ marks: sectionMarks(db, bookOrFail(id(c.req.param('id'))).id, Number(c.req.param('ord'))) }))
  app.post('/api/marks', async (c) => c.json(addHighlight(db, await c.req.json())))
  app.post('/api/marks/ink', async (c) => c.json(addInk(db, await c.req.json())))
  app.post('/api/marks/ai', async (c) => {
    const job = askAi(marks, (await c.req.json()) as { bookId: number; ord: number; what: AiWhat; start: number; end: number; ask?: string; replyTo?: number })
    void runJob(marks, job.id) // the page shows a placeholder and asks again until it is done
    return c.json(job)
  })
  app.post('/api/marks/:id/retry', (c) => {
    const markId = id(c.req.param('id'))
    retryJob(db, markId)
    void runJob(marks, markId)
    return c.json({ id: markId })
  })
  app.patch('/api/marks/:id', async (c) => c.json(updateMark(db, id(c.req.param('id')), (await c.req.json()) as { color?: string; body?: string })))
  app.delete('/api/marks/:id', (c) => {
    deleteMark(marks, id(c.req.param('id')))
    return c.json({ ok: true })
  })
  app.get('/api/marks/:id/image', (c) => {
    const m = getMark(db, id(c.req.param('id')))
    const res = m.file ? file(join(marks.dir, basename(m.file))) : null
    if (!res) return c.notFound()
    // A diagram is drawn by the tutor: opened on its own it may still not run or load anything.
    res.headers.set('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
    res.headers.set('x-content-type-options', 'nosniff')
    return res
  })
  // ---- remembering ----
  const recall = { db, tutor, visuals: marks.dir, mediaDir: cfg.mediaDir }
  app.post('/api/recall/check', async (c) => c.json(await check(recall, (await c.req.json()) as CheckInput)))
  app.post('/api/recall/:id/propose', async (c) => c.json(await propose(recall, id(c.req.param('id')), ((await c.req.json()) as { picks?: { start: number; end: number }[] }).picks ?? [])))
  app.post('/api/recall/:id/cards', async (c) => c.json(await addCards(recall, id(c.req.param('id')), ((await c.req.json()) as { cards?: CardInput[] }).cards ?? [])))
  app.post('/api/recall/:id/done', (c) => {
    skipCards(db, id(c.req.param('id')))
    return c.json({ ok: true })
  })
  app.get('/api/books/:id/sections/:ord/finish', (c) => c.json(finishInfo(db, bookOrFail(id(c.req.param('id'))).id, Number(c.req.param('ord')))))

  app.get('/api/saved', (c) => c.json(saved(db)))

  // ---- learn ----
  app.post('/api/learn/:deckId/next', async (c) => c.json(await nextIdea(db, tutor, deckOrFail(id(c.req.param('deckId'))).id)))
  app.get('/api/learn/ideas/:id', (c) => c.json(ideaView(db, id(c.req.param('id')))))
  app.post('/api/learn/ideas/:id/guess', async (c) => {
    const body = (await c.req.json()) as { guess?: string }
    return c.json(await lockGuess(db, tutor, id(c.req.param('id')), body.guess ?? ''))
  })
  app.post('/api/learn/ideas/:id/explain', async (c) => {
    const body = (await c.req.json()) as { explanation?: string; limits?: string }
    return c.json(await explain(db, tutor, id(c.req.param('id')), body.explanation ?? '', body.limits ?? ''))
  })
  app.post('/api/learn/ideas/:id/finish', async (c) => {
    const body = (await c.req.json()) as { cards?: ProposedCard[] }
    return c.json(await finish(db, id(c.req.param('id')), body.cards ?? []))
  })
  app.post('/api/learn/ideas/:id/skip', (c) => {
    skipIdea(db, id(c.req.param('id')))
    return c.json({ ok: true })
  })

  // ---- orientation: the first ten minutes with a book ----
  app.get('/api/orient', (c) => {
    const oid = findOrientation(db, id(c.req.query('deck')), id(c.req.query('book')))
    return c.json({ orientation: oid ? orientationView(db, oid) : null })
  })
  app.post('/api/orient', async (c) => c.json(await startOrientation(db, tutor, (await c.req.json()) as StartInput)))
  app.get('/api/orient/:id', (c) => c.json(orientationView(db, id(c.req.param('id')))))
  app.delete('/api/orient/:id', (c) => {
    restart(db, id(c.req.param('id')))
    return c.json({ ok: true })
  })
  app.post('/api/orient/:id/answers', async (c) => {
    const body = (await c.req.json()) as { answers?: { rowId: number; guess: string; sure: boolean }[] }
    return c.json(await answerCases(db, tutor, id(c.req.param('id')), body.answers ?? []))
  })
  app.post('/api/orient/:id/start', async (c) => c.json(chooseStart(db, id(c.req.param('id')), Number(((await c.req.json()) as { ord: number }).ord))))
  app.post('/api/orient/:id/commit', async (c) => c.json(commit(db, id(c.req.param('id')), ((await c.req.json()) as { commitment?: string }).commitment ?? '')))
  app.post('/api/orient/:id/rows', async (c) => c.json(addRow(db, id(c.req.param('id')), ((await c.req.json()) as { label?: string }).label ?? '')))
  app.patch('/api/orient/rows/:rowId', async (c) => c.json(updateRow(db, id(c.req.param('rowId')), (await c.req.json()) as { label?: string; applied?: string })))
  app.delete('/api/orient/rows/:rowId', (c) => c.json(deleteRow(db, id(c.req.param('rowId')))))
  app.post('/api/orient/rows/:rowId/open', async (c) => c.json(await openRow(db, tutor, id(c.req.param('rowId')))))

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
