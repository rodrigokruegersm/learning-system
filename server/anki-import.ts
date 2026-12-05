import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { DB } from './db.ts'
import { tx } from './db.ts'
import { DEFAULT_OPTIONS } from './options.ts'
import { newSched, reviewSched, State, type Sched } from './scheduler.ts'
import { stripHtml } from './browse.ts'

const require = createRequire(import.meta.url)

export type AnkiLocation = { collection: string; media: string; profile: string }

/** Where Anki keeps its profiles on this Mac. */
export function findAnkiProfiles(base = join(homedir(), 'Library', 'Application Support', 'Anki2')): AnkiLocation[] {
  if (!existsSync(base)) return []
  return readdirSync(base)
    .map((profile) => ({ profile, collection: join(base, profile, 'collection.anki2'), media: join(base, profile, 'collection.media') }))
    .filter((p) => existsSync(p.collection) && statSync(p.collection).isFile())
}

// ---- A very small protobuf reader: enough for Anki's note-type and template settings. ----
function readVarint(buf: Uint8Array, pos: number): [number, number] {
  let result = 0
  let shift = 1
  for (;;) {
    const b = buf[pos++]
    result += (b & 0x7f) * shift
    if (!(b & 0x80)) return [result, pos]
    shift *= 128
  }
}

export function protoFields(buf: Uint8Array): Map<number, (number | Uint8Array)[]> {
  const out = new Map<number, (number | Uint8Array)[]>()
  let pos = 0
  while (pos < buf.length) {
    let key: number
    ;[key, pos] = readVarint(buf, pos)
    const field = Math.floor(key / 8)
    const wire = key % 8
    let value: number | Uint8Array
    if (wire === 0) [value, pos] = readVarint(buf, pos)
    else if (wire === 2) {
      let len: number
      ;[len, pos] = readVarint(buf, pos)
      value = buf.subarray(pos, pos + len)
      pos += len
    } else if (wire === 5) {
      value = 0
      pos += 4
    } else if (wire === 1) {
      value = 0
      pos += 8
    } else break
    out.set(field, [...(out.get(field) ?? []), value])
  }
  return out
}

const text = (v: number | Uint8Array | undefined) => (v instanceof Uint8Array ? new TextDecoder().decode(v) : '')

// ---- Anki card templates ----
const CLOZE = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g

function cloze(html: string, n: number, side: 'q' | 'a'): string {
  return html.replace(CLOZE, (_a, num: string, answer: string, hint?: string) => {
    if (Number(num) !== n) return answer
    return side === 'q' ? `<span class="cloze">[${hint || '...'}]</span>` : `<span class="cloze">${answer}</span>`
  })
}

export type TemplateContext = { ord: number; side: 'q' | 'a'; front?: string; deck: string; tags: string; card: string; type: string }

export function renderTemplate(tpl: string, fields: Record<string, string>, ctx: TemplateContext): string {
  const filled = (name: string) => {
    const c = name.match(/^c(\d+)$/)
    if (c) return Number(c[1]) === ctx.ord + 1
    return stripHtml(fields[name] ?? '').length > 0 || /<img|\[sound:/i.test(fields[name] ?? '')
  }
  let out = tpl
  const section = /\{\{([#^])\s*([^}]+?)\s*\}\}([\s\S]*?)\{\{\/\s*\2\s*\}\}/
  for (let guard = 0; guard < 200 && section.test(out); guard++) {
    out = out.replace(section, (_a, kind: string, name: string, body: string) => ((kind === '#') === filled(name) ? body : ''))
  }
  out = out.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_a, expr: string) => {
    const parts = expr.split(':').map((p) => p.trim())
    const name = parts.pop() as string
    if (name === 'FrontSide') return ctx.front ?? ''
    if (name === 'Tags') return ctx.tags
    if (name === 'Deck' || name === 'Subdeck') return ctx.deck
    if (name === 'Card') return ctx.card
    if (name === 'Type') return ctx.type
    let value = fields[name] ?? ''
    for (const filter of parts.reverse()) {
      const f = filter.split(' ')[0]
      if (f === 'cloze') value = cloze(value, ctx.ord + 1, ctx.side)
      else if (f === 'type' || f === 'tts' || f === 'tts-voices') value = ''
      else if (f === 'text') value = stripHtml(value)
      else if (f === 'hint') value = value ? `<details><summary>Hint</summary>${value}</details>` : ''
    }
    return value
  })
  return out
}

/** Point images and sounds at our own media folder. */
export function rewriteMedia(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\[sound:([^\]]+)\]/g, (_a, file: string) => `<audio controls src="/media/${encodeURIComponent(file)}"></audio>`)
    .replace(/\b(src)\s*=\s*(["'])(?!https?:|data:|\/)([^"']+)\2/gi, (_a, attr: string, q: string, file: string) => `${attr}=${q}/media/${encodeURIComponent(decodeSafe(file))}${q}`)
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

export type ImportSummary = { decks: number; notes: number; cards: number; alreadyHad: number; media: number; reviews: number }

type ANote = { id: number; mid: number; tags: string; flds: string }
type ACard = { id: number; nid: number; did: number; ord: number; type: number; queue: number; due: number; ivl: number; factor: number; reps: number; lapses: number }

/**
 * Bring an Anki collection in. Anki's file is only read: we work on a temporary copy.
 * Running it again adds what is new and leaves what is already here alone.
 */
export async function importAnki(db: DB, loc: { collection: string; media?: string }, mediaOut: string, now = Date.now()): Promise<ImportSummary> {
  if (!existsSync(loc.collection)) throw new Error('No Anki collection was found at that location.')
  const { DatabaseSync: Sqlite } = require('node:sqlite') as { DatabaseSync: typeof DatabaseSync }
  const tmp = mkdtempSync(join(tmpdir(), 'anki-import-'))
  const copy = join(tmp, 'collection.anki2')
  copyFileSync(loc.collection, copy)
  for (const ext of ['-wal', '-shm']) if (existsSync(loc.collection + ext)) copyFileSync(loc.collection + ext, copy + ext)
  try {
    // Anki sorts names with its own rule, which stock SQLite cannot load. On the copy, swap it for the built-in one.
    let a = new Sqlite(copy, { defensive: false } as never)
    a.exec('PRAGMA writable_schema = ON')
    a.prepare("UPDATE sqlite_master SET sql = replace(replace(sql, 'COLLATE unicase', 'COLLATE NOCASE'), 'collate unicase', 'collate nocase') WHERE sql LIKE '%unicase%'").run()
    a.exec('PRAGMA writable_schema = OFF')
    a.close()
    a = new Sqlite(copy)
    a.exec('REINDEX')

    const col = a.prepare('SELECT crt, ver FROM col').get() as { crt: number; ver: number }
    const hasTables = a.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'notetypes'").get()
    if (!hasTables) throw new Error('This Anki collection uses an older file format. Open it once in a recent Anki and try again.')

    const fieldNames = new Map<number, string[]>()
    for (const f of a.prepare('SELECT ntid, ord, name FROM fields ORDER BY ntid, ord').all() as { ntid: number; ord: number; name: string }[]) {
      const list = fieldNames.get(f.ntid) ?? []
      list[f.ord] = f.name
      fieldNames.set(f.ntid, list)
    }
    const templates = new Map<number, { name: string; q: string; a: string }[]>()
    for (const t of a.prepare('SELECT ntid, ord, name, config FROM templates ORDER BY ntid, ord').all() as { ntid: number; ord: number; name: string; config: Uint8Array }[]) {
      const p = protoFields(t.config)
      const list = templates.get(t.ntid) ?? []
      list[t.ord] = { name: t.name, q: text(p.get(1)?.[0]), a: text(p.get(2)?.[0]) }
      templates.set(t.ntid, list)
    }
    const noteTypes = new Map<number, { name: string; cloze: boolean; css: string }>()
    for (const n of a.prepare('SELECT id, name, config FROM notetypes').all() as { id: number; name: string; config: Uint8Array }[]) {
      const p = protoFields(n.config)
      noteTypes.set(n.id, { name: n.name, cloze: p.get(1)?.[0] === 1, css: text(p.get(3)?.[0]) })
    }

    const aDecks = a.prepare('SELECT id, name FROM decks').all() as { id: number; name: string }[]
    const aCards = a.prepare('SELECT id, nid, did, ord, type, queue, due, ivl, factor, reps, lapses FROM cards ORDER BY due, id').all() as ACard[]
    const aNotes = new Map<number, ANote>()
    for (const n of a.prepare('SELECT id, mid, tags, flds FROM notes').all() as ANote[]) aNotes.set(n.id, n)
    const aRevlog = a.prepare('SELECT id, cid, ease, ivl, time, type FROM revlog').all() as { id: number; cid: number; ease: number; ivl: number; time: number; type: number }[]
    a.close()

    // Scheduling records are built before the write transaction because the scheduler is asynchronous.
    const have = new Set((await db.all<{ anki_id: number }>('SELECT anki_id FROM cards WHERE anki_id IS NOT NULL')).map((r) => r.anki_id))
    const fresh = aCards.filter((c) => !have.has(c.id) && aNotes.has(c.nid))
    const scheds = new Map<number, { sched: Sched; state: number; due: number; interval: number }>()
    for (const c of fresh) {
      if (c.type === 2 || c.type === 3) {
        // Review cards: Anki stores the due date as a day number counted from the collection's creation.
        const dueAt = c.type === 2 ? (col.crt + c.due * 86_400) * 1000 : now
        const difficulty = 10 - (Math.min(Math.max(c.factor, 1300), 3000) - 1300) / 170
        const sched = await reviewSched(DEFAULT_OPTIONS, now, { intervalDays: c.ivl, dueAt, difficulty, reps: c.reps, lapses: c.lapses })
        scheds.set(c.id, { sched, state: State.Review, due: dueAt, interval: Math.max(1, c.ivl) })
      } else {
        // New cards, and the handful still in their first learning steps, start fresh here.
        scheds.set(c.id, { sched: await newSched(DEFAULT_OPTIONS, now), state: State.New, due: now, interval: 0 })
      }
    }

    const summary = await tx(db, async (db) => {
      const usedDecks = new Set(fresh.map((c) => c.did))
      const deckMap = new Map<number, number>()
      let decksMade = 0
      const ensure = async (path: string[]): Promise<number> => {
        let parent: number | null = null
        for (const part of path) {
          const found: { id: number } | undefined =
            parent === null
              ? await db.get<{ id: number }>('SELECT id FROM decks WHERE LOWER(name) = LOWER(?) AND parent_id IS NULL', part)
              : await db.get<{ id: number }>('SELECT id FROM decks WHERE LOWER(name) = LOWER(?) AND parent_id = ?', part, parent)
          if (found) parent = found.id
          else {
            parent = await db.insert("INSERT INTO decks(name, parent_id, origin, created_at) VALUES(?,?, 'anki', ?)", part, parent, now)
            decksMade++
          }
        }
        return parent as number
      }
      for (const d of aDecks) if (usedDecks.has(d.id)) deckMap.set(d.id, await ensure(d.name.split('\x1f')))

      const noteMap = new Map<number, number>()
      for (const r of await db.all<{ id: number; anki_id: number }>('SELECT id, anki_id FROM notes WHERE anki_id IS NOT NULL')) noteMap.set(r.anki_id, r.id)
      const cardMap = new Map<number, number>()
      let notesMade = 0
      let position = (await db.get<{ p: number }>('SELECT COALESCE(MAX(position), 0) AS p FROM cards'))!.p

      for (const c of fresh) {
        const n = aNotes.get(c.nid) as ANote
        const nt = noteTypes.get(n.mid)
        const tpls = templates.get(n.mid) ?? []
        const tpl = nt?.cloze ? tpls[0] : tpls[c.ord]
        if (!nt || !tpl) continue
        const names = fieldNames.get(n.mid) ?? []
        const values = n.flds.split('\x1f')
        const fields: Record<string, string> = {}
        names.forEach((name, i) => (fields[name] = values[i] ?? ''))
        const deckName = (aDecks.find((d) => d.id === c.did)?.name ?? '').split('\x1f').join('::')
        const ctx = { ord: c.ord, deck: deckName, tags: n.tags.trim(), card: tpl.name, type: nt.name }
        const front = rewriteMedia(renderTemplate(tpl.q, fields, { ...ctx, side: 'q' }))
        const back = rewriteMedia(renderTemplate(tpl.a, fields, { ...ctx, side: 'a', front }))

        let noteId = noteMap.get(n.id)
        if (!noteId) {
          noteId = await db.insert(
            "INSERT INTO notes(type, fields, source, tags, css, anki_id, created_at, updated_at) VALUES('anki', ?, '', ?, ?, ?, ?, ?)",
            JSON.stringify(fields),
            n.tags.trim(),
            nt.css,
            n.id,
            n.id,
            now,
          )
          noteMap.set(n.id, noteId)
          notesMade++
        }
        const s = scheds.get(c.id)!
        const suspended = c.queue === -1 ? 1 : 0
        const cardId = await db.insert(
          'INSERT INTO cards(note_id, deck_id, ord, front, back, state, due, interval, reps, lapses, sched, position, suspended, anki_id, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          noteId,
          deckMap.get(c.did) as number,
          c.ord,
          front,
          back,
          s.state,
          s.due,
          s.interval,
          s.state === State.New ? 0 : c.reps,
          s.state === State.New ? 0 : c.lapses,
          JSON.stringify(s.sched),
          ++position,
          suspended,
          c.id,
          c.id,
        )
        cardMap.set(c.id, cardId)
      }

      // Past reviews come along so Stats has your history. They cannot be undone from here.
      let reviews = 0
      for (const r of aRevlog) {
        const cardId = cardMap.get(r.cid)
        if (!cardId || r.ease < 1 || r.ease > 4) continue
        const prevState = r.type === 1 ? State.Review : r.type === 2 ? State.Relearning : State.Learning
        await db.run('INSERT INTO revlog(card_id, rating, prev_state, prev, review_at, duration_ms, new_interval, imported) VALUES(?,?,?,NULL,?,?,?,1)', cardId, r.ease, prevState, r.id, r.time, r.ivl > 0 ? r.ivl : 0)
        reviews++
      }
      return { decks: decksMade, notes: notesMade, cards: cardMap.size, alreadyHad: aCards.length - fresh.length, media: 0, reviews }
    })

    if (loc.media && existsSync(loc.media)) {
      mkdirSync(mediaOut, { recursive: true })
      for (const file of readdirSync(loc.media)) {
        const to = join(mediaOut, file)
        if (existsSync(to)) continue
        try {
          if (statSync(join(loc.media, file)).isFile()) {
            copyFileSync(join(loc.media, file), to)
            summary.media++
          }
        } catch {
          // A file Anki lists but that cannot be read is skipped; the card still imports.
        }
      }
    }
    return summary
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
