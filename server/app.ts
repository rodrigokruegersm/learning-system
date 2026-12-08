import { Hono, type Context } from 'hono'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import {
  buildSessionCookie,
  clearSessionCookie,
  createSessionToken,
  loginWithSupabase,
  readCookie,
  sendLoginLink,
  SESSION_COOKIE,
  userFromAccessToken,
  verifySessionToken,
  type AuthConfig,
} from './auth.ts'
import type { DB } from './db.ts'
import { getMeta, setMeta } from './db.ts'
import { createDeck, deckTree, deleteDeck, fullName, getDeck, renameDeck, saveOptions, subtreeIds, subtreeIdsFrom } from './decks.ts'
import { resolveOptions } from './options.ts'
import { createNote, updateCardSides, updateNote, type NoteFields, type NoteType } from './notes.ts'
import { answerCard, bulk, counts, next, undo, type BulkAction } from './study.ts'
import { browse } from './browse.ts'
import { stats } from './stats.ts'
import { getProgress, parseDay, recordActivity, type ActivityKind } from './progress.ts'
import { findAnkiProfiles, importAnki } from './anki-import.ts'
import { newSched, type Rating } from './scheduler.ts'
import { dayStart, DAY_MS } from './time.ts'
import { bookDeck, deckBooks, listBooks, parseBook, saveBook, setDeckBooks } from './books.ts'
import { explain, finish, ideaView, learnState, lockGuess, nextIdea, skipIdea, suggestGrade, type ProposedCard } from './learn.ts'
import { addRow, answerCases, chooseStart, commit, deleteRow, findOrientation, openRow, orientationView, restart, startOrientation, updateRow, type StartInput } from './orient.ts'
import { addHighlight, addInk, askAi, deleteMark, getMark, retryJob, runJob, saved, sectionMarks, updateMark, type AiWhat } from './marks.ts'
import { addCards, check, finishInfo, propose, recallStates, skipCards, type CardInput, type CheckInput } from './recall.ts'
import { makeDraw, type Draw } from './draw.ts'
import { createLocalFileStore, MIME, mimeOf, type FileStore } from './storage.ts'
import { makeTutor, TutorError, type Tutor } from './tutor.ts'

export type AppConfig = {
  db: DB
  mediaDir?: string
  store?: FileStore
  distDir?: string
  ankiBase?: string
  tutor?: Tutor
  draw?: Draw | null
  auth?: AuthConfig
  background?: (p: Promise<unknown>) => void
}

function staticFile(path: string): Response | null {
  if (!existsSync(path) || !statSync(path).isFile()) return null
  const ext = extname(path).toLowerCase()
  return new Response(readFileSync(path), {
    headers: {
      ...(ext === '.svg' ? { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" } : {}),
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-cache' : 'max-age=3600',
    },
  })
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
  const store = cfg.store ?? createLocalFileStore(cfg.mediaDir ?? '/tmp/learning-system-media', join(cfg.mediaDir ?? '/tmp/learning-system-media', '..', 'visuals'))
  const marks = { db, tutor, draw: cfg.draw === undefined ? makeDraw() : cfg.draw, store }
  const bg = cfg.background ?? ((p: Promise<unknown>) => { void p })
  const app = new Hono()

  app.onError((err, c) => {
    const known = err instanceof Problem || err instanceof TutorError || !(err instanceof TypeError || err instanceof ReferenceError || err instanceof SyntaxError)
    if (!known) console.error(err)
    return c.json({ error: known ? err.message : 'Something went wrong on the server. The details are in its log.' }, known ? 400 : 500)
  })

  // ---- auth ----
  const sessionOf = (cookieHeader: string | undefined) => (cfg.auth ? verifySessionToken(readCookie(cookieHeader, SESSION_COOKIE), cfg.auth.jwtSecret) : null)

  app.get('/api/auth/me', (c) => {
    if (!cfg.auth) return c.json({ authRequired: false, authenticated: true, email: null })
    const s = sessionOf(c.req.header('cookie'))
    return c.json({ authRequired: true, authenticated: !!s, email: s?.email ?? null })
  })

  const signIn = async (c: Context, user: { sub: string; email: string }) => {
    const token = createSessionToken(user, cfg.auth!.jwtSecret)
    const secure = c.req.header('x-forwarded-proto') === 'https' || c.req.url.startsWith('https://')
    c.header('set-cookie', buildSessionCookie(token, secure))
    await recordActivity(db, { kind: 'login', day: parseDay(c.req.header('x-local-day')), label: 'Signed in', oncePerDay: true }).catch(() => undefined)
    return c.json({ ok: true, email: user.email })
  }

  app.post('/api/auth/login', async (c) => {
    if (!cfg.auth) return c.json({ ok: true, email: null })
    const body = (await c.req.json().catch(() => ({}))) as { email?: string; password?: string }
    return signIn(c, await loginWithSupabase(cfg.auth, body.email ?? '', body.password ?? ''))
  })

  // Sign-in by emailed link. The device that asks keeps a request id and polls; the link, opened
  // anywhere, approves that request. So an installed app signs in even if the link opens in a browser.
  type LoginRequest = { email: string; exp: number; user?: { sub: string; email: string } }
  const LOGIN_TTL_MS = 15 * 60 * 1000
  const loginKey = (requestId: unknown) => {
    if (typeof requestId !== 'string' || !/^[a-f0-9]{48}$/.test(requestId)) throw new Problem('That sign-in request is not valid. Ask for a new link.')
    return `login:${requestId}`
  }
  const loginRequest = async (requestId: unknown): Promise<{ key: string; req: LoginRequest }> => {
    const key = loginKey(requestId)
    const raw = await getMeta(db, key)
    const req = raw ? (JSON.parse(raw) as LoginRequest) : null
    if (!req || req.exp < Date.now()) {
      if (req) await db.run('DELETE FROM meta WHERE key = ?', key)
      throw new Problem('That sign-in request has expired. Ask for a new link.')
    }
    return { key, req }
  }

  app.post('/api/auth/link', async (c) => {
    if (!cfg.auth) return c.json({ ok: true, requestId: null })
    const body = (await c.req.json().catch(() => ({}))) as { email?: string }
    const requestId = randomBytes(24).toString('hex')
    const proto = c.req.header('x-forwarded-proto') ?? new URL(c.req.url).protocol.replace(':', '')
    const host = c.req.header('x-forwarded-host') ?? c.req.header('host') ?? new URL(c.req.url).host
    const sent = await sendLoginLink(cfg.auth, body.email ?? '', `${proto}://${host}/?login=${requestId}`)
    await db.run("DELETE FROM meta WHERE key LIKE 'login:%'")
    await setMeta(db, loginKey(requestId), JSON.stringify({ email: sent.email, exp: Date.now() + LOGIN_TTL_MS } satisfies LoginRequest))
    return c.json({ ok: true, requestId })
  })

  app.post('/api/auth/link/approve', async (c) => {
    if (!cfg.auth) return c.json({ ok: true, email: null })
    const body = (await c.req.json().catch(() => ({}))) as { requestId?: string; accessToken?: string; here?: boolean }
    const { key, req } = await loginRequest(body.requestId)
    const user = await userFromAccessToken(cfg.auth, body.accessToken ?? '')
    if (user.email !== req.email) throw new Problem('That sign-in link belongs to a different account.')
    if (body.here) {
      await db.run('DELETE FROM meta WHERE key = ?', key)
      return signIn(c, user)
    }
    await setMeta(db, key, JSON.stringify({ ...req, user } satisfies LoginRequest))
    return c.json({ ok: true, email: user.email })
  })

  app.post('/api/auth/link/claim', async (c) => {
    if (!cfg.auth) return c.json({ ok: true, email: null })
    const body = (await c.req.json().catch(() => ({}))) as { requestId?: string }
    const { key, req } = await loginRequest(body.requestId)
    if (!req.user) return c.json({ ok: false, pending: true })
    await db.run('DELETE FROM meta WHERE key = ?', key)
    return signIn(c, req.user)
  })

  app.post('/api/auth/logout', (c) => {
    const secure = c.req.header('x-forwarded-proto') === 'https' || c.req.url.startsWith('https://')
    c.header('set-cookie', clearSessionCookie(secure))
    return c.json({ ok: true })
  })

  if (cfg.auth) {
    app.use('/api/*', async (c, nextFn) => {
      if (c.req.path.startsWith('/api/auth/')) return nextFn()
      if (!sessionOf(c.req.header('cookie'))) return c.json({ error: 'Please sign in.' }, 401)
      return nextFn()
    })
    app.use('/media/*', async (c, nextFn) => {
      if (!sessionOf(c.req.header('cookie'))) return c.text('Unauthorized', 401)
      return nextFn()
    })
  }

  const deckOrFail = async (deckId: number) => {
    const deck = await getDeck(db, deckId)
    if (!deck) throw new Problem('That deck does not exist.')
    return deck
  }

  // ---- decks ----
  app.get('/api/decks', async (c) => {
    const now = Date.now()
    const [tree, cardCounts, t] = await Promise.all([
      deckTree(db),
      db.all<{ deck_id: number; n: number }>('SELECT deck_id, COUNT(*) AS n FROM cards GROUP BY deck_id'),
      db.get<{ n: number; ms: number }>('SELECT COUNT(*) AS n, COALESCE(SUM(duration_ms), 0) AS ms FROM revlog WHERE imported = 0 AND review_at >= ?', dayStart(now)),
    ])
    const totals = new Map<number, number>()
    for (const r of cardCounts) totals.set(r.deck_id, r.n)
    const decks = await Promise.all(
      tree.map(async (d) => ({
        id: d.id,
        name: d.name,
        depth: d.depth,
        parentId: d.parent_id,
        origin: d.origin,
        counts: await counts(db, d.id, now),
        total: subtreeIdsFrom(d.id, tree).reduce((a, x) => a + (totals.get(x) ?? 0), 0),
      })),
    )
    return c.json({ decks, studied: { cards: t!.n, seconds: Math.round(t!.ms / 1000) } })
  })

  app.post('/api/decks', async (c) => {
    const body = (await c.req.json()) as { name?: string; parentId?: number | null; goal?: string; bookIds?: number[] }
    const newId = await createDeck(db, body.name ?? '', body.parentId ?? null)
    if (body.goal?.trim()) await db.run('UPDATE decks SET goal = ? WHERE id = ?', body.goal.trim(), newId)
    if (body.bookIds?.length) await setDeckBooks(db, newId, body.bookIds.map((x) => id(String(x))))
    return c.json({ id: newId })
  })

  app.get('/api/decks/:id', async (c) => {
    const deck = await deckOrFail(id(c.req.param('id')))
    const [{ options, ownerId }, ids, dBooks, learn, deckCounts, name] = await Promise.all([
      resolveOptions(db, deck.id),
      subtreeIds(db, deck.id),
      deckBooks(db, deck.id),
      learnState(db, deck.id),
      counts(db, deck.id),
      fullName(db, deck.id),
    ])
    const total = (await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM cards WHERE deck_id IN (${ids.map(() => '?').join(',')})`, ...ids))!.n
    const books = await Promise.all(
      dBooks.map(async (b) => {
        const oid = await findOrientation(db, deck.id, b.id)
        const step = oid ? (await db.get<{ step: string }>('SELECT step FROM orientations WHERE id = ?', oid))?.step ?? null : null
        return { id: b.id, title: b.title, author: b.author, sections: b.sections, at: Math.min(b.cursor_ord, b.sections), orientationId: oid, oriented: step === 'done' }
      }),
    )
    return c.json({
      deck: { id: deck.id, name: deck.name, fullName: name, parentId: deck.parent_id, origin: deck.origin, subDecks: ids.length - 1, goal: deck.goal ?? '' },
      books,
      learn,
      counts: deckCounts,
      total,
      options,
      optionsOwner: ownerId && ownerId !== deck.id ? { id: ownerId, name: await fullName(db, ownerId) } : null,
    })
  })

  app.patch('/api/decks/:id', async (c) => {
    const deck = await deckOrFail(id(c.req.param('id')))
    const body = (await c.req.json()) as { name?: string; options?: Record<string, unknown>; goal?: string; bookIds?: number[] }
    if (body.name !== undefined) await renameDeck(db, deck.id, body.name)
    if (body.goal !== undefined) await db.run('UPDATE decks SET goal = ? WHERE id = ?', body.goal.trim(), deck.id)
    if (body.bookIds) await setDeckBooks(db, deck.id, body.bookIds.map((x) => id(String(x))))
    const options = body.options ? await saveOptions(db, deck.id, body.options) : (await resolveOptions(db, deck.id)).options
    return c.json({ options })
  })

  app.delete('/api/decks/:id', async (c) => c.json({ deletedCards: await deleteDeck(db, (await deckOrFail(id(c.req.param('id')))).id) }))

  // ---- study ----
  app.get('/api/study/:deckId/next', async (c) => c.json(await next(db, (await deckOrFail(id(c.req.param('deckId')))).id)))

  app.post('/api/study/answer', async (c) => {
    const body = (await c.req.json()) as { cardId: number; rating: number; durationMs?: number }
    const cardId = id(String(body.cardId))
    const rating = body.rating as Rating
    const res = await answerCard(db, cardId, rating, Date.now(), Math.max(0, Number(body.durationMs) || 0))
    const xp = rating >= 3 ? 10 : rating === 2 ? 5 : 2
    await recordActivity(db, { kind: 'card', day: parseDay(c.req.header('x-local-day')), xp, label: 'Reviewed a card', refId: cardId }).catch(() => undefined)
    return c.json(res)
  })

  app.post('/api/study/suggest', async (c) => {
    const body = (await c.req.json()) as { cardId: number; answer?: string }
    if (!body.answer?.trim()) throw new Problem('There is no typed answer to check.')
    return c.json(await suggestGrade(db, tutor, id(String(body.cardId)), body.answer))
  })

  app.post('/api/study/undo', async (c) => c.json({ undone: await undo(db) }))

  // ---- notes and cards ----
  app.post('/api/notes', async (c) => {
    const body = (await c.req.json()) as { type: NoteType; deckId: number; fields: NoteFields; source?: string; tags?: string }
    return c.json(await createNote(db, body))
  })

  app.get('/api/notes/:id', async (c) => {
    const noteId = id(c.req.param('id'))
    const note = await db.get<{ id: number; type: string; fields: string; source: string; tags: string }>('SELECT id, type, fields, source, tags FROM notes WHERE id = ?', noteId)
    if (!note) throw new Problem('That card no longer exists.')
    const cards = await db.all<{ id: number; deck_id: number; front: string; back: string }>('SELECT id, deck_id, front, back, state, suspended FROM cards WHERE note_id = ? ORDER BY ord', noteId)
    return c.json({ ...note, fields: JSON.parse(note.fields), deckId: cards[0]?.deck_id ?? null, cards })
  })

  app.patch('/api/notes/:id', async (c) => {
    const body = (await c.req.json()) as { fields?: NoteFields; source?: string; tags?: string; deckId?: number }
    await updateNote(db, id(c.req.param('id')), body)
    return c.json({ ok: true })
  })

  app.patch('/api/cards/:id', async (c) => {
    const body = (await c.req.json()) as { front?: string; back?: string }
    await updateCardSides(db, id(c.req.param('id')), body.front ?? '', body.back ?? '')
    return c.json({ ok: true })
  })

  app.get('/api/browse', async (c) => {
    const limit = Math.min(500, Math.max(1, Number(c.req.query('limit')) || 200))
    return c.json(await browse(db, c.req.query('q') ?? '', limit, Math.max(0, Number(c.req.query('offset')) || 0)))
  })

  app.post('/api/cards/bulk', async (c) => {
    const body = (await c.req.json()) as { ids: number[]; action: BulkAction; deckId?: number }
    const ids = (body.ids ?? []).map((x) => id(String(x)))
    const fresh = new Map<number, string>()
    if (body.action === 'forget') {
      for (const cardId of ids) {
        const card = await db.get<{ deck_id: number }>('SELECT deck_id FROM cards WHERE id = ?', cardId)
        if (card) fresh.set(cardId, JSON.stringify(await newSched((await resolveOptions(db, card.deck_id)).options, Date.now())))
      }
    }
    return c.json({ changed: await bulk(db, ids, body.action, { deckId: body.deckId, resetSched: (cardId) => fresh.get(cardId) as string }) })
  })

  // ---- stats and today ----
  app.get('/api/stats', async (c) => {
    const raw = c.req.query('deck')
    const deckId = raw ? (await deckOrFail(id(raw))).id : null
    return c.json(await stats(db, deckId, deckId ? (await resolveOptions(db, deckId)).options.desiredRetention : null))
  })

  // ---- daily streak, XP & activity ----
  app.get('/api/progress', async (c) => {
    const day = parseDay(c.req.header('x-local-day'))
    await recordActivity(db, { kind: 'login', day, label: 'Checked in', oncePerDay: true })
    return c.json(await getProgress(db, day))
  })

  app.post('/api/activity', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      kind?: string
      day?: string
      xp?: number
      label?: string
      refId?: number | null
      oncePerDay?: boolean
      oncePerRefPerDay?: boolean
    }
    const allowed: ActivityKind[] = ['login', 'card', 'deck', 'passage', 'highlight', 'learning']
    if (!body.kind || !allowed.includes(body.kind as ActivityKind)) throw new Problem('Unknown activity kind.')
    const day = parseDay(body.day ?? c.req.header('x-local-day'))
    return c.json(
      await recordActivity(db, {
        kind: body.kind as ActivityKind,
        day,
        xp: typeof body.xp === 'number' ? body.xp : undefined,
        label: body.label,
        refId: typeof body.refId === 'number' ? body.refId : null,
        oncePerDay: !!body.oncePerDay,
        oncePerRefPerDay: !!body.oncePerRefPerDay,
      }),
    )
  })

  app.get('/api/today', async (c) => {
    const now = Date.now()
    const day = parseDay(c.req.header('x-local-day'), now)
    await recordActivity(db, { kind: 'login', day, label: 'Checked in', oncePerDay: true })
    const [tree, pace, days, books] = await Promise.all([
      deckTree(db),
      db.get<{ ms: number | null }>('SELECT AVG(duration_ms) AS ms FROM revlog WHERE imported = 0 AND duration_ms > 0 AND review_at >= ?', now - 30 * DAY_MS),
      db.all<{ review_at: number }>('SELECT DISTINCT review_at FROM revlog WHERE imported = 0 AND review_at >= ?', dayStart(now) - 6 * DAY_MS),
      listBooks(db),
    ])
    const top = tree.filter((d) => d.depth === 0)
    const per = await Promise.all(top.map(async (d) => ({ id: d.id, name: d.name, counts: await counts(db, d.id, now) })))
    const total = per.reduce((a, d) => ({ new: a.new + d.counts.new, learn: a.learn + d.counts.learn, review: a.review + d.counts.review }), { new: 0, learn: 0, review: 0 })
    const secondsPerCard = pace?.ms ? Math.min(60, Math.max(5, pace.ms / 1000)) : 20
    const cards = total.new + total.learn + total.review
    const learnItems = await Promise.all(
      top.map(async (d) => {
        const [st, steps] = await Promise.all([learnState(db, d.id, now), db.all<{ step: string }>('SELECT step FROM orientations WHERE deck_id = ?', d.id)])
        return { id: d.id, name: d.name, ...st, ready: !steps.length || steps.some((s) => s.step === 'done') }
      }),
    )
    return c.json({
      decks: per.filter((d) => d.counts.new + d.counts.learn + d.counts.review > 0),
      total,
      minutes: Math.max(1, Math.round((cards * secondsPerCard) / 60)),
      studiedDays: new Set(days.map((r) => dayStart(r.review_at))).size,
      learn: learnItems
        // A book still being started is continued from its own row, not from two places.
        .filter((d) => d.ready && (d.openIdeaId !== null || (d.hasMore && d.doneToday === 0)))
        .map((d) => ({ id: d.id, name: d.name, inProgress: d.openIdeaId !== null })),
      books,
      hasDecks: top.length > 0,
      progress: await getProgress(db, day, now),
    })
  })

  // ---- library ----
  app.get('/api/tutor', (c) => c.json({ mode: tutor.mode, pictures: !!marks.draw }))

  app.get('/api/books', async (c) => c.json({ books: await listBooks(db) }))

  app.post('/api/books', async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    if (!bytes.length) throw new Problem('That file is empty.')
    if (bytes.length > 300 * 1024 * 1024) throw new Problem('That file is over 300 MB.')
    const parsed = await parseBook(c.req.query('name') ?? 'book', bytes)
    const bookId = await saveBook(db, parsed)
    return c.json({ id: bookId, title: parsed.title, author: parsed.author, sections: parsed.sections.length })
  })

  // Direct-to-storage upload flow for large books (> 4 MB) on Vercel serverless.
  app.post('/api/books/upload-url', async (c) => {
    if (!store.createUploadUrl) return c.json({ direct: false })
    const body = (await c.req.json().catch(() => ({}))) as { name?: string }
    const upload = await store.createUploadUrl(body.name ?? 'book.epub')
    return c.json({ direct: true, ...upload })
  })

  app.post('/api/books/from-storage', async (c) => {
    if (!store.downloadUpload || !store.deleteUpload) throw new Problem('Direct storage upload is not enabled.')
    const body = (await c.req.json()) as { path?: string; name?: string }
    if (!body.path) throw new Problem('Missing upload path.')
    try {
      const bytes = await store.downloadUpload(body.path)
      if (!bytes.length) throw new Problem('That file is empty.')
      const parsed = await parseBook(body.name ?? 'book', bytes)
      const bookId = await saveBook(db, parsed)
      return c.json({ id: bookId, title: parsed.title, author: parsed.author, sections: parsed.sections.length })
    } finally {
      await store.deleteUpload(body.path).catch(() => undefined)
    }
  })

  const bookOrFail = async (bookId: number) => {
    const book = await db.get<{ id: number; title: string; author: string; format: string; chars: number }>('SELECT id, title, author, format, chars FROM books WHERE id = ?', bookId)
    if (!book) throw new Problem('That book is not in the library.')
    return book
  }

  app.get('/api/books/:id', async (c) => {
    const book = await bookOrFail(id(c.req.param('id')))
    const [sections, decks, recalls] = await Promise.all([
      db.all<{ ord: number; title: string; chars: number }>('SELECT ord, title, LENGTH(text) AS chars FROM sections WHERE book_id = ? ORDER BY ord', book.id),
      db.all('SELECT d.id, d.name FROM deck_books db JOIN decks d ON d.id = db.deck_id WHERE db.book_id = ? ORDER BY LOWER(d.name), d.name', book.id),
      recallStates(db, book.id),
    ])
    return c.json({ ...book, sections, decks, recalls })
  })

  app.get('/api/books/:id/sections/:ord', async (c) => {
    const book = await bookOrFail(id(c.req.param('id')))
    const ord = Number(c.req.param('ord'))
    const [section, lastRow] = await Promise.all([
      db.get<{ ord: number; title: string; text: string }>('SELECT ord, title, text FROM sections WHERE book_id = ? AND ord = ?', book.id, ord),
      db.get<{ n: number }>('SELECT MAX(ord) AS n FROM sections WHERE book_id = ?', book.id),
    ])
    if (!section) throw new Problem('That part of the book does not exist.')
    return c.json({ book: { id: book.id, title: book.title, author: book.author }, ...section, last: lastRow!.n })
  })

  app.post('/api/books/:id/open', async (c) => c.json({ deckId: await bookDeck(db, (await bookOrFail(id(c.req.param('id')))).id) }))

  app.patch('/api/books/:id', async (c) => {
    const book = await bookOrFail(id(c.req.param('id')))
    const body = (await c.req.json()) as { title?: string; author?: string }
    const title = body.title === undefined ? book.title : body.title.trim()
    if (!title) throw new Problem('Give the book a title.')
    await db.run('UPDATE books SET title = ?, author = ? WHERE id = ?', title, body.author === undefined ? book.author : body.author.trim(), book.id)
    return c.json({ ok: true })
  })

  app.delete('/api/books/:id', async (c) => {
    const book = await bookOrFail(id(c.req.param('id')))
    const withFiles = await db.all<{ id: number }>("SELECT id FROM marks WHERE book_id = ? AND file <> ''", book.id)
    for (const m of withFiles) await deleteMark(marks, m.id)
    await db.run('DELETE FROM books WHERE id = ?', book.id)
    return c.json({ ok: true })
  })

  // ---- marks on the page ----
  app.get('/api/books/:id/sections/:ord/marks', async (c) => c.json({ marks: await sectionMarks(db, (await bookOrFail(id(c.req.param('id')))).id, Number(c.req.param('ord'))) }))
  app.post('/api/marks', async (c) => {
    const mark = await addHighlight(db, await c.req.json())
    await recordActivity(db, { kind: 'highlight', day: parseDay(c.req.header('x-local-day')), xp: 15, label: 'Highlighted a passage', refId: mark.id }).catch(() => undefined)
    return c.json(mark)
  })
  app.post('/api/marks/ink', async (c) => c.json(await addInk(db, await c.req.json())))
  app.post('/api/marks/ai', async (c) => {
    const job = await askAi(marks, (await c.req.json()) as { bookId: number; ord: number; what: AiWhat; start: number; end: number; ask?: string; replyTo?: number })
    bg(runJob(marks, job.id)) // the page shows a placeholder and asks again until it is done
    return c.json(job)
  })
  app.post('/api/marks/:id/retry', async (c) => {
    const markId = id(c.req.param('id'))
    await retryJob(db, markId)
    bg(runJob(marks, markId))
    return c.json({ id: markId })
  })
  app.patch('/api/marks/:id', async (c) => c.json(await updateMark(db, id(c.req.param('id')), (await c.req.json()) as { color?: string; body?: string })))
  app.delete('/api/marks/:id', async (c) => {
    await deleteMark(marks, id(c.req.param('id')))
    return c.json({ ok: true })
  })
  app.get('/api/marks/:id/image', async (c) => {
    const m = await getMark(db, id(c.req.param('id')))
    if (!m.file) return c.notFound()
    const bytes = await store.getVisualBytes(m.file)
    if (!bytes) return c.notFound()
    // A diagram is drawn by the tutor: opened on its own it may still not run or load anything.
    return new Response(Buffer.from(bytes), {
      headers: {
        'content-type': mimeOf(m.file),
        'cache-control': 'private, max-age=3600',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'x-content-type-options': 'nosniff',
      },
    })
  })

  // ---- remembering ----
  const recall = { db, tutor, store }
  app.post('/api/recall/check', async (c) => {
    const res = await check(recall, (await c.req.json()) as CheckInput)
    await recordActivity(db, { kind: 'learning', day: parseDay(c.req.header('x-local-day')), xp: 30, label: 'Completed active recall', refId: res.id }).catch(() => undefined)
    return c.json(res)
  })
  app.post('/api/recall/:id/propose', async (c) => c.json(await propose(recall, id(c.req.param('id')), ((await c.req.json()) as { picks?: { start: number; end: number }[] }).picks ?? [])))
  app.post('/api/recall/:id/cards', async (c) => c.json(await addCards(recall, id(c.req.param('id')), ((await c.req.json()) as { cards?: CardInput[] }).cards ?? [])))
  app.post('/api/recall/:id/done', async (c) => {
    await skipCards(db, id(c.req.param('id')))
    return c.json({ ok: true })
  })
  app.get('/api/books/:id/sections/:ord/finish', async (c) => c.json(await finishInfo(db, (await bookOrFail(id(c.req.param('id')))).id, Number(c.req.param('ord')))))

  app.get('/api/saved', async (c) => c.json(await saved(db)))

  // ---- learn ----
  app.post('/api/learn/:deckId/next', async (c) => c.json(await nextIdea(db, tutor, (await deckOrFail(id(c.req.param('deckId')))).id)))
  app.get('/api/learn/ideas/:id', async (c) => c.json(await ideaView(db, id(c.req.param('id')))))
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
    const ideaId = id(c.req.param('id'))
    const res = await finish(db, ideaId, body.cards ?? [])
    await recordActivity(db, { kind: 'learning', day: parseDay(c.req.header('x-local-day')), xp: 30, label: 'Finished a learning idea', refId: ideaId }).catch(() => undefined)
    return c.json(res)
  })
  app.post('/api/learn/ideas/:id/skip', async (c) => {
    await skipIdea(db, id(c.req.param('id')))
    return c.json({ ok: true })
  })

  // ---- orientation: the first ten minutes with a book ----
  app.get('/api/orient', async (c) => {
    const oid = await findOrientation(db, id(c.req.query('deck')), id(c.req.query('book')))
    return c.json({ orientation: oid ? await orientationView(db, oid) : null })
  })
  app.post('/api/orient', async (c) => c.json(await startOrientation(db, tutor, (await c.req.json()) as StartInput)))
  app.get('/api/orient/:id', async (c) => c.json(await orientationView(db, id(c.req.param('id')))))
  app.delete('/api/orient/:id', async (c) => {
    await restart(db, id(c.req.param('id')))
    return c.json({ ok: true })
  })
  app.post('/api/orient/:id/answers', async (c) => {
    const body = (await c.req.json()) as { answers?: { rowId: number; guess: string; sure: boolean }[] }
    return c.json(await answerCases(db, tutor, id(c.req.param('id')), body.answers ?? []))
  })
  app.post('/api/orient/:id/start', async (c) => c.json(await chooseStart(db, id(c.req.param('id')), Number(((await c.req.json()) as { ord: number }).ord))))
  app.post('/api/orient/:id/commit', async (c) => c.json(await commit(db, id(c.req.param('id')), ((await c.req.json()) as { commitment?: string }).commitment ?? '')))
  app.post('/api/orient/:id/rows', async (c) => c.json(await addRow(db, id(c.req.param('id')), ((await c.req.json()) as { label?: string }).label ?? '')))
  app.patch('/api/orient/rows/:rowId', async (c) => c.json(await updateRow(db, id(c.req.param('rowId')), (await c.req.json()) as { label?: string; applied?: string })))
  app.delete('/api/orient/rows/:rowId', async (c) => c.json(await deleteRow(db, id(c.req.param('rowId')))))
  app.post('/api/orient/rows/:rowId/open', async (c) => c.json(await openRow(db, tutor, id(c.req.param('rowId')))))

  // ---- Anki ----
  app.get('/api/anki', async (c) => c.json({ profiles: cfg.store?.kind === 'supabase' ? [] : findAnkiProfiles(cfg.ankiBase).map((p) => p.profile), lastImport: await getMeta(db, 'anki_import') }))

  app.post('/api/anki/import', async (c) => {
    if (cfg.store?.kind === 'supabase') throw new Problem('Anki desktop import runs locally on your Mac.')
    const body = (await c.req.json().catch(() => ({}))) as { profile?: string }
    const profiles = findAnkiProfiles(cfg.ankiBase)
    const loc = profiles.find((p) => p.profile === body.profile) ?? profiles[0]
    if (!loc) throw new Problem('Anki was not found on this Mac.')
    const summary = await importAnki(db, loc, cfg.mediaDir ?? '/tmp/learning-system-media')
    await setMeta(db, 'anki_import', JSON.stringify({ at: Date.now(), profile: loc.profile, ...summary }))
    return c.json(summary)
  })

  // ---- files ----
  app.get('/media/:file', async (c) => (await store.getMediaResponse(c.req.param('file'))) ?? c.notFound())

  if (cfg.distDir) {
    const dist = cfg.distDir
    app.get('*', (c) => {
      const path = normalize(join(dist, new URL(c.req.url).pathname))
      if (!path.startsWith(dist)) return c.notFound()
      return staticFile(path) ?? staticFile(join(dist, 'index.html')) ?? c.notFound()
    })
  }

  return app
}
