import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export type DB = DatabaseSync

const SCHEMA = `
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
  end INTEGER NOT NULL DEFAULT 0,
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
  end INTEGER NOT NULL,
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
  end INTEGER NOT NULL DEFAULT 0,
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
`

export function openDb(path: string): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
  db.exec(SCHEMA)
  const ideaCols = db.prepare('PRAGMA table_info(ideas)').all() as { name: string }[]
  if (!ideaCols.some((c) => c.name === 'purpose')) db.exec("ALTER TABLE ideas ADD COLUMN purpose TEXT NOT NULL DEFAULT 'apply'")
  const deckCols = db.prepare('PRAGMA table_info(decks)').all() as { name: string }[]
  if (!deckCols.some((c) => c.name === 'goal')) db.exec("ALTER TABLE decks ADD COLUMN goal TEXT NOT NULL DEFAULT ''")
  return db
}

/** Run fn inside a transaction; rolls back if it throws. */
export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

export function getMeta(db: DB, key: string): string | null {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined
  return row ? row.value : null
}

export function setMeta(db: DB, key: string, value: string) {
  db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}
