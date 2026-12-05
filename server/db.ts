import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import pg from 'pg'

pg.types.setTypeParser(20, (v: string) => Number(v)) // BIGINT / COUNT(*) -> number
pg.types.setTypeParser(1700, (v: string) => Number(v)) // NUMERIC / AVG(...) -> number

const require = createRequire(import.meta.url)

export type SqlParam = string | number | boolean | null | Uint8Array

export interface DB {
  readonly dialect: 'sqlite' | 'postgres'
  get<T = Record<string, unknown>>(sql: string, ...params: SqlParam[]): Promise<T | undefined>
  all<T = Record<string, unknown>>(sql: string, ...params: SqlParam[]): Promise<T[]>
  run(sql: string, ...params: SqlParam[]): Promise<{ changes: number; lastInsertRowid: number }>
  insert(sql: string, ...params: SqlParam[]): Promise<number>
  exec(sql: string): Promise<void>
  tx<T>(fn: (db: DB) => Promise<T>): Promise<T>
  close(): Promise<void>
}

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS decks (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id INTEGER REFERENCES decks(id) ON DELETE CASCADE,
  origin TEXT,
  options TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,
  fields TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '',
  css TEXT,
  anki_id INTEGER UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  deck_id INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL DEFAULT 0,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  state INTEGER NOT NULL DEFAULT 0,
  due INTEGER NOT NULL,
  interval REAL NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  sched TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  suspended INTEGER NOT NULL DEFAULT 0,
  leech INTEGER NOT NULL DEFAULT 0,
  buried_until INTEGER NOT NULL DEFAULT 0,
  anki_id INTEGER UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS revlog (
  id INTEGER PRIMARY KEY,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL,
  prev_state INTEGER NOT NULL,
  prev TEXT,
  review_at INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  new_interval REAL NOT NULL DEFAULT 0,
  imported INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL,
  chars INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  title TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deck_books (
  deck_id INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  cursor_ord INTEGER NOT NULL DEFAULT 0,
  cursor_char INTEGER NOT NULL DEFAULT 0,
  linked_at INTEGER NOT NULL,
  PRIMARY KEY (deck_id, book_id)
);
CREATE TABLE IF NOT EXISTS ideas (
  id INTEGER PRIMARY KEY,
  deck_id INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
  book_title TEXT NOT NULL,
  section_ord INTEGER NOT NULL,
  section_title TEXT NOT NULL,
  title TEXT NOT NULL,
  question TEXT NOT NULL,
  passage TEXT NOT NULL,
  rubric TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  guess TEXT,
  gap TEXT,
  explanation TEXT,
  limits TEXT,
  feedback TEXT,
  cards_added INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  done_at INTEGER
);
CREATE TABLE IF NOT EXISTS orientations (
  id INTEGER PRIMARY KEY,
  deck_id INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,
  anchor TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT '',
  due TEXT NOT NULL DEFAULT '',
  baseline TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT '',
  thesis TEXT NOT NULL DEFAULT '',
  thesis_ord INTEGER NOT NULL DEFAULT -1,
  suggest_ord INTEGER NOT NULL DEFAULT -1,
  suggest_reason TEXT NOT NULL DEFAULT '',
  start_ord INTEGER NOT NULL DEFAULT -1,
  surprise_row INTEGER,
  commitment TEXT NOT NULL DEFAULT '',
  step TEXT NOT NULL DEFAULT 'cases',
  created_at INTEGER NOT NULL,
  done_at INTEGER,
  UNIQUE (deck_id, book_id)
);
CREATE TABLE IF NOT EXISTS orient_rows (
  id INTEGER PRIMARY KEY,
  orientation_id INTEGER NOT NULL REFERENCES orientations(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  label TEXT NOT NULL,
  prompt TEXT NOT NULL,
  section_ord INTEGER NOT NULL DEFAULT -1,
  passage TEXT NOT NULL DEFAULT '',
  rubric TEXT NOT NULL DEFAULT '[]',
  guess TEXT,
  sure INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT '',
  idea_id INTEGER REFERENCES ideas(id) ON DELETE SET NULL,
  applied TEXT NOT NULL DEFAULT '',
  applied_at INTEGER
);
CREATE TABLE IF NOT EXISTS recalls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  section_ord INTEGER NOT NULL,
  kind TEXT NOT NULL,
  start INTEGER NOT NULL DEFAULT 0,
  "end" INTEGER NOT NULL DEFAULT 0,
  explanation TEXT NOT NULL,
  verdict TEXT NOT NULL,
  points TEXT NOT NULL DEFAULT '[]',
  tries INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  done_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_recalls_section ON recalls(book_id, section_ord);
CREATE TABLE IF NOT EXISTS note_sources (
  note_id INTEGER PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
  book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
  section_ord INTEGER NOT NULL,
  start INTEGER NOT NULL,
  "end" INTEGER NOT NULL,
  passage TEXT NOT NULL,
  explanation TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_note_sources ON note_sources(book_id, section_ord);
CREATE TABLE IF NOT EXISTS marks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  section_ord INTEGER NOT NULL,
  kind TEXT NOT NULL,
  start INTEGER NOT NULL DEFAULT 0,
  "end" INTEGER NOT NULL DEFAULT 0,
  quote TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'yellow',
  body TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  by TEXT NOT NULL DEFAULT 'me',
  what TEXT NOT NULL DEFAULT '',
  ask TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ready',
  error TEXT NOT NULL DEFAULT '',
  file TEXT NOT NULL DEFAULT '',
  anchor TEXT NOT NULL DEFAULT '',
  stroke TEXT NOT NULL DEFAULT '',
  scene TEXT NOT NULL DEFAULT '',
  reply_to INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_marks_section ON marks(book_id, section_ord);
CREATE INDEX IF NOT EXISTS idx_orient_rows ON orient_rows(orientation_id, ord);
CREATE INDEX IF NOT EXISTS idx_sections_book ON sections(book_id, ord);
CREATE INDEX IF NOT EXISTS idx_ideas_deck ON ideas(deck_id, status);
CREATE INDEX IF NOT EXISTS idx_cards_deck ON cards(deck_id);
CREATE INDEX IF NOT EXISTS idx_cards_note ON cards(note_id);
CREATE INDEX IF NOT EXISTS idx_cards_state_due ON cards(state, due);
CREATE INDEX IF NOT EXISTS idx_revlog_time ON revlog(review_at);
CREATE INDEX IF NOT EXISTS idx_revlog_card ON revlog(card_id);
CREATE TABLE IF NOT EXISTS activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  xp INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL DEFAULT '',
  ref_id INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_day ON activity_log(day);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created_at);
`

export const PG_SCHEMA = `
CREATE TABLE IF NOT EXISTS decks (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id BIGINT REFERENCES decks(id) ON DELETE CASCADE,
  origin TEXT,
  options TEXT,
  goal TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS notes (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  type TEXT NOT NULL,
  fields TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '',
  css TEXT,
  anki_id BIGINT UNIQUE,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS cards (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  note_id BIGINT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  deck_id BIGINT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL DEFAULT 0,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  state INTEGER NOT NULL DEFAULT 0,
  due BIGINT NOT NULL,
  interval DOUBLE PRECISION NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  sched TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  suspended INTEGER NOT NULL DEFAULT 0,
  leech INTEGER NOT NULL DEFAULT 0,
  buried_until BIGINT NOT NULL DEFAULT 0,
  anki_id BIGINT UNIQUE,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS revlog (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  card_id BIGINT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL,
  prev_state INTEGER NOT NULL,
  prev TEXT,
  review_at BIGINT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  new_interval DOUBLE PRECISION NOT NULL DEFAULT 0,
  imported INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS books (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL,
  chars INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS sections (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  book_id BIGINT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  title TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deck_books (
  deck_id BIGINT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  book_id BIGINT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  cursor_ord INTEGER NOT NULL DEFAULT 0,
  cursor_char INTEGER NOT NULL DEFAULT 0,
  linked_at BIGINT NOT NULL,
  PRIMARY KEY (deck_id, book_id)
);
CREATE TABLE IF NOT EXISTS ideas (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  deck_id BIGINT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  book_id BIGINT REFERENCES books(id) ON DELETE SET NULL,
  book_title TEXT NOT NULL,
  section_ord INTEGER NOT NULL,
  section_title TEXT NOT NULL,
  title TEXT NOT NULL,
  question TEXT NOT NULL,
  passage TEXT NOT NULL,
  rubric TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  guess TEXT,
  gap TEXT,
  explanation TEXT,
  limits TEXT,
  feedback TEXT,
  cards_added INTEGER NOT NULL DEFAULT 0,
  purpose TEXT NOT NULL DEFAULT 'apply',
  created_at BIGINT NOT NULL,
  done_at BIGINT
);
CREATE TABLE IF NOT EXISTS orientations (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  deck_id BIGINT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  book_id BIGINT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,
  anchor TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT '',
  due TEXT NOT NULL DEFAULT '',
  baseline TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT '',
  thesis TEXT NOT NULL DEFAULT '',
  thesis_ord INTEGER NOT NULL DEFAULT -1,
  suggest_ord INTEGER NOT NULL DEFAULT -1,
  suggest_reason TEXT NOT NULL DEFAULT '',
  start_ord INTEGER NOT NULL DEFAULT -1,
  surprise_row BIGINT,
  commitment TEXT NOT NULL DEFAULT '',
  step TEXT NOT NULL DEFAULT 'cases',
  created_at BIGINT NOT NULL,
  done_at BIGINT,
  UNIQUE (deck_id, book_id)
);
CREATE TABLE IF NOT EXISTS orient_rows (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  orientation_id BIGINT NOT NULL REFERENCES orientations(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  label TEXT NOT NULL,
  prompt TEXT NOT NULL,
  section_ord INTEGER NOT NULL DEFAULT -1,
  passage TEXT NOT NULL DEFAULT '',
  rubric TEXT NOT NULL DEFAULT '[]',
  guess TEXT,
  sure INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT '',
  idea_id BIGINT REFERENCES ideas(id) ON DELETE SET NULL,
  applied TEXT NOT NULL DEFAULT '',
  applied_at BIGINT
);
CREATE TABLE IF NOT EXISTS recalls (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  book_id BIGINT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  section_ord INTEGER NOT NULL,
  kind TEXT NOT NULL,
  start INTEGER NOT NULL DEFAULT 0,
  "end" INTEGER NOT NULL DEFAULT 0,
  explanation TEXT NOT NULL,
  verdict TEXT NOT NULL,
  points TEXT NOT NULL DEFAULT '[]',
  tries INTEGER NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL,
  done_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_recalls_section ON recalls(book_id, section_ord);
CREATE TABLE IF NOT EXISTS note_sources (
  note_id BIGINT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
  book_id BIGINT REFERENCES books(id) ON DELETE SET NULL,
  section_ord INTEGER NOT NULL,
  start INTEGER NOT NULL,
  "end" INTEGER NOT NULL,
  passage TEXT NOT NULL,
  explanation TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_note_sources ON note_sources(book_id, section_ord);
CREATE TABLE IF NOT EXISTS marks (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  book_id BIGINT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  section_ord INTEGER NOT NULL,
  kind TEXT NOT NULL,
  start INTEGER NOT NULL DEFAULT 0,
  "end" INTEGER NOT NULL DEFAULT 0,
  quote TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'yellow',
  body TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  by TEXT NOT NULL DEFAULT 'me',
  what TEXT NOT NULL DEFAULT '',
  ask TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ready',
  error TEXT NOT NULL DEFAULT '',
  file TEXT NOT NULL DEFAULT '',
  anchor TEXT NOT NULL DEFAULT '',
  stroke TEXT NOT NULL DEFAULT '',
  scene TEXT NOT NULL DEFAULT '',
  reply_to BIGINT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_marks_section ON marks(book_id, section_ord);
CREATE INDEX IF NOT EXISTS idx_orient_rows ON orient_rows(orientation_id, ord);
CREATE INDEX IF NOT EXISTS idx_sections_book ON sections(book_id, ord);
CREATE INDEX IF NOT EXISTS idx_ideas_deck ON ideas(deck_id, status);
CREATE INDEX IF NOT EXISTS idx_cards_deck ON cards(deck_id);
CREATE INDEX IF NOT EXISTS idx_cards_note ON cards(note_id);
CREATE INDEX IF NOT EXISTS idx_cards_state_due ON cards(state, due);
CREATE INDEX IF NOT EXISTS idx_revlog_time ON revlog(review_at);
CREATE INDEX IF NOT EXISTS idx_revlog_card ON revlog(card_id);
CREATE TABLE IF NOT EXISTS activity_log (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  xp INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL DEFAULT '',
  ref_id BIGINT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_day ON activity_log(day);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created_at);
`

export function toPgSql(sql: string): string {
  let i = 0
  let out = ''
  let inSingle = false
  for (let k = 0; k < sql.length; k++) {
    const ch = sql[k]
    if (ch === "'") {
      if (inSingle && sql[k + 1] === "'") {
        out += "''"
        k++
        continue
      }
      inSingle = !inSingle
      out += ch
    } else if (ch === '?' && !inSingle) {
      out += `$${++i}`
    } else {
      out += ch
    }
  }
  return out
}

function sqliteParams(params: SqlParam[]): SQLInputValue[] {
  return params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p))
}

export function openDb(path: string): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const { DatabaseSync: Sqlite } = require('node:sqlite') as { DatabaseSync: typeof DatabaseSync }
  const raw = new Sqlite(path)
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
  raw.exec(SQLITE_SCHEMA)
  const ideaCols = raw.prepare('PRAGMA table_info(ideas)').all() as { name: string }[]
  if (!ideaCols.some((c) => c.name === 'purpose')) raw.exec("ALTER TABLE ideas ADD COLUMN purpose TEXT NOT NULL DEFAULT 'apply'")
  const deckCols = raw.prepare('PRAGMA table_info(decks)').all() as { name: string }[]
  if (!deckCols.some((c) => c.name === 'goal')) raw.exec("ALTER TABLE decks ADD COLUMN goal TEXT NOT NULL DEFAULT ''")

  let depth = 0
  const db: DB = {
    dialect: 'sqlite',
    async get<T>(sql: string, ...params: SqlParam[]): Promise<T | undefined> {
      return raw.prepare(sql).get(...sqliteParams(params)) as T | undefined
    },
    async all<T>(sql: string, ...params: SqlParam[]): Promise<T[]> {
      return raw.prepare(sql).all(...sqliteParams(params)) as T[]
    },
    async run(sql: string, ...params: SqlParam[]) {
      const res = raw.prepare(sql).run(...sqliteParams(params))
      return { changes: Number(res.changes), lastInsertRowid: Number(res.lastInsertRowid) }
    },
    async insert(sql: string, ...params: SqlParam[]): Promise<number> {
      const res = raw.prepare(sql).run(...sqliteParams(params))
      return Number(res.lastInsertRowid)
    },
    async exec(sql: string) {
      raw.exec(sql)
    },
    async tx<T>(fn: (txDb: DB) => Promise<T>): Promise<T> {
      const sp = depth > 0 ? `sp_${depth}` : null
      depth++
      raw.exec(sp ? `SAVEPOINT ${sp}` : 'BEGIN')
      try {
        const out = await fn(db)
        raw.exec(sp ? `RELEASE SAVEPOINT ${sp}` : 'COMMIT')
        return out
      } catch (e) {
        raw.exec(sp ? `ROLLBACK TO SAVEPOINT ${sp}` : 'ROLLBACK')
        throw e
      } finally {
        depth--
      }
    },
    async close() {
      raw.close()
    },
  }
  return db
}

type Queryable = Pick<pg.PoolClient, 'query'>

function wrapPgQueryable(q: Queryable, txFn: <T>(fn: (db: DB) => Promise<T>) => Promise<T>, closeFn: () => Promise<void>): DB {
  return {
    dialect: 'postgres',
    async get<T>(sql: string, ...params: SqlParam[]): Promise<T | undefined> {
      const res = await q.query(toPgSql(sql), params)
      return res.rows[0] as T | undefined
    },
    async all<T>(sql: string, ...params: SqlParam[]): Promise<T[]> {
      const res = await q.query(toPgSql(sql), params)
      return res.rows as T[]
    },
    async run(sql: string, ...params: SqlParam[]) {
      const res = await q.query(toPgSql(sql), params)
      return { changes: res.rowCount ?? 0, lastInsertRowid: 0 }
    },
    async insert(sql: string, ...params: SqlParam[]): Promise<number> {
      const pgSql = /\bRETURNING\b/i.test(sql) ? toPgSql(sql) : `${toPgSql(sql)} RETURNING id`
      const res = await q.query(pgSql, params)
      return Number((res.rows[0] as { id: number } | undefined)?.id ?? 0)
    },
    async exec(sql: string) {
      await q.query(sql)
    },
    tx: txFn,
    close: closeFn,
  }
}

export function openPgDb(connectionString: string): DB {
  const needsSsl = !/localhost|127\.0\.0\.1/.test(connectionString)
  // Strip sslmode from URL so pg uses our explicit ssl config cleanly across Supabase pooler & direct URLs.
  const cleanUrl = connectionString.replace(/([?&])sslmode=[^&]*&?/i, '$1').replace(/[?&]$/, '')
  const pool = new pg.Pool({
    connectionString: cleanUrl,
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
  })

  const runTx = async <T>(fn: (txDb: DB) => Promise<T>): Promise<T> => {
    const client = await pool.connect()
    let depth = 0
    const nestedTx = async <U>(inner: (d: DB) => Promise<U>): Promise<U> => {
      const sp = `sp_${++depth}`
      await client.query(`SAVEPOINT ${sp}`)
      try {
        const res = await inner(txDb)
        await client.query(`RELEASE SAVEPOINT ${sp}`)
        return res
      } catch (e) {
        await client.query(`ROLLBACK TO SAVEPOINT ${sp}`)
        throw e
      }
    }
    const txDb = wrapPgQueryable(client, nestedTx, async () => {})
    await client.query('BEGIN')
    try {
      const out = await fn(txDb)
      await client.query('COMMIT')
      return out
    } catch (e) {
      await client.query('ROLLBACK')
      throw e
    } finally {
      client.release()
    }
  }

  return wrapPgQueryable(pool, runTx, () => pool.end())
}

export async function ensurePgSchema(db: DB): Promise<void> {
  await db.exec(PG_SCHEMA)
}

/** Run fn inside a transaction; rolls back if it throws. */
export function tx<T>(db: DB, fn: (txDb: DB) => Promise<T>): Promise<T> {
  return db.tx(fn)
}

export async function getMeta(db: DB, key: string): Promise<string | null> {
  const row = await db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)
  return row ? row.value : null
}

export async function setMeta(db: DB, key: string, value: string): Promise<void> {
  await db.run('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value)
}
