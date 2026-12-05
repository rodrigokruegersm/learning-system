import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { ensurePgSchema, openDb, openPgDb, type DB, type SqlParam } from '../server/db.ts'
import { encodeStorageKey, mimeOf } from '../server/storage.ts'

const BUCKET = 'learning-media'

type TableSpec = {
  name: string
  columns: string[]
  batchSize?: number
  hasIdSeq?: boolean
  sortRows?: (rows: Record<string, unknown>[]) => Record<string, unknown>[]
}

function quoteIdent(col: string): string {
  return col === 'end' ? '"end"' : col
}

function sortDecksTopologically(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  const byId = new Map<number, Record<string, unknown>>()
  for (const r of rows) byId.set(Number(r.id), r)
  const visited = new Set<number>()
  const out: Record<string, unknown>[] = []
  const visit = (id: number) => {
    if (visited.has(id)) return
    const row = byId.get(id)
    if (!row) return
    visited.add(id)
    if (row.parent_id != null) visit(Number(row.parent_id))
    out.push(row)
  }
  for (const r of rows) visit(Number(r.id))
  return out
}

const TABLES: TableSpec[] = [
  {
    name: 'decks',
    columns: ['id', 'name', 'parent_id', 'origin', 'options', 'goal', 'created_at'],
    hasIdSeq: true,
    sortRows: sortDecksTopologically,
  },
  {
    name: 'notes',
    columns: ['id', 'type', 'fields', 'source', 'tags', 'css', 'anki_id', 'created_at', 'updated_at'],
    batchSize: 200,
    hasIdSeq: true,
  },
  {
    name: 'cards',
    columns: [
      'id', 'note_id', 'deck_id', 'ord', 'front', 'back', 'state', 'due',
      'interval', 'reps', 'lapses', 'sched', 'position', 'suspended', 'leech',
      'buried_until', 'anki_id', 'created_at',
    ],
    batchSize: 200,
    hasIdSeq: true,
  },
  {
    name: 'revlog',
    columns: ['id', 'card_id', 'rating', 'prev_state', 'prev', 'review_at', 'duration_ms', 'new_interval', 'imported'],
    batchSize: 200,
    hasIdSeq: true,
  },
  {
    name: 'meta',
    columns: ['key', 'value'],
  },
  {
    name: 'books',
    columns: ['id', 'title', 'author', 'format', 'chars', 'created_at'],
    batchSize: 20,
    hasIdSeq: true,
  },
  {
    name: 'sections',
    columns: ['id', 'book_id', 'ord', 'title', 'text'],
    batchSize: 20,
    hasIdSeq: true,
  },
  {
    name: 'deck_books',
    columns: ['deck_id', 'book_id', 'cursor_ord', 'cursor_char', 'linked_at'],
  },
  {
    name: 'ideas',
    columns: [
      'id', 'deck_id', 'book_id', 'book_title', 'section_ord', 'section_title',
      'title', 'question', 'passage', 'rubric', 'status', 'guess', 'gap',
      'explanation', 'limits', 'feedback', 'cards_added', 'purpose', 'created_at', 'done_at',
    ],
    hasIdSeq: true,
  },
  {
    name: 'orientations',
    columns: [
      'id', 'deck_id', 'book_id', 'purpose', 'anchor', 'audience', 'due',
      'baseline', 'kind', 'thesis', 'thesis_ord', 'suggest_ord', 'suggest_reason',
      'start_ord', 'surprise_row', 'commitment', 'step', 'created_at', 'done_at',
    ],
    hasIdSeq: true,
  },
  {
    name: 'orient_rows',
    columns: [
      'id', 'orientation_id', 'ord', 'label', 'prompt', 'section_ord',
      'passage', 'rubric', 'guess', 'sure', 'state', 'idea_id', 'applied', 'applied_at',
    ],
    hasIdSeq: true,
  },
  {
    name: 'recalls',
    columns: ['id', 'book_id', 'section_ord', 'kind', 'start', 'end', 'explanation', 'verdict', 'points', 'tries', 'created_at', 'done_at'],
    hasIdSeq: true,
  },
  {
    name: 'note_sources',
    columns: ['note_id', 'book_id', 'section_ord', 'start', 'end', 'passage', 'explanation'],
  },
  {
    name: 'marks',
    columns: [
      'id', 'book_id', 'section_ord', 'kind', 'start', 'end', 'quote', 'color',
      'body', 'title', 'by', 'what', 'ask', 'status', 'error', 'file',
      'anchor', 'stroke', 'scene', 'reply_to', 'created_at',
    ],
    hasIdSeq: true,
  },
]

async function migrateTable(sqlite: DB, pg: DB, spec: TableSpec): Promise<{ src: number; dst: number }> {
  const colsSql = spec.columns.map(quoteIdent).join(', ')
  let rows = await sqlite.all<Record<string, unknown>>(`SELECT ${colsSql} FROM ${spec.name}`)
  if (spec.sortRows) rows = spec.sortRows(rows)

  const batchSize = spec.batchSize ?? 100
  const rowPlaceholders = `(${spec.columns.map(() => '?').join(', ')})`

  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize)
    const valuesSql = batch.map(() => rowPlaceholders).join(', ')
    const params: SqlParam[] = []
    for (const row of batch) {
      for (const col of spec.columns) {
        const v = row[col]
        params.push((v === undefined ? null : v) as SqlParam)
      }
    }
    await pg.run(`INSERT INTO ${spec.name} (${colsSql}) VALUES ${valuesSql} ON CONFLICT DO NOTHING`, ...params)
  }

  if (spec.hasIdSeq) {
    await pg.get(
      `SELECT setval(pg_get_serial_sequence('${spec.name}', 'id'), COALESCE((SELECT MAX(id) FROM ${spec.name}), 1), (SELECT COUNT(*) > 0 FROM ${spec.name}))`,
    )
  }

  const dstRow = await pg.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${spec.name}`)
  return { src: rows.length, dst: Number(dstRow?.n ?? 0) }
}

async function listAllInFolder(
  storage: ReturnType<ReturnType<typeof createClient>['storage']['from']>,
  prefix: string,
): Promise<Set<string>> {
  const existing = new Set<string>()
  let offset = 0
  const limit = 1000
  while (true) {
    const { data, error } = await storage.list(prefix, { limit, offset })
    if (error) throw new Error(`Failed listing storage folder ${prefix}: ${error.message}`)
    if (!data || data.length === 0) break
    for (const item of data) {
      if (item.name) existing.add(`${prefix}/${item.name}`)
    }
    if (data.length < limit) break
    offset += data.length
  }
  return existing
}

async function migrateFolder(
  supabaseUrl: string,
  serviceRoleKey: string,
  localDir: string,
  prefix: 'media' | 'visuals',
): Promise<void> {
  if (!existsSync(localDir)) {
    console.log(`[storage:${prefix}] ${localDir} does not exist, skipping.`)
    return
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data: buckets, error: listErr } = await supabase.storage.listBuckets()
  if (listErr) throw new Error(`Could not list buckets: ${listErr.message}`)
  if (!buckets?.some((b) => b.name === BUCKET)) {
    const { error: createErr } = await supabase.storage.createBucket(BUCKET, { public: false })
    if (createErr) throw new Error(`Could not create bucket ${BUCKET}: ${createErr.message}`)
    console.log(`[storage] Created private bucket "${BUCKET}".`)
  }

  const storage = supabase.storage.from(BUCKET)
  const existing = await listAllInFolder(storage, prefix)

  const files = readdirSync(localDir).filter((name) => {
    if (name === '.DS_Store') return false
    const st = statSync(join(localDir, name))
    return st.isFile()
  })

  const pending = files.filter((name) => !existing.has(encodeStorageKey(prefix, name)))
  console.log(`[storage:${prefix}] ${files.length} local files, ${existing.size} already in bucket, ${pending.length} to upload.`)
  if (pending.length === 0) return

  const concurrency = 20
  let cursor = 0
  let uploaded = 0
  let failed = 0
  const failures: string[] = []
  const startedAt = Date.now()

  const worker = async () => {
    while (true) {
      const idx = cursor++
      if (idx >= pending.length) return
      const name = pending[idx]!
      const key = encodeStorageKey(prefix, name)
      const data = readFileSync(join(localDir, name))
      const contentType = mimeOf(name)

      let ok = false
      let lastErr = ''
      for (let attempt = 1; attempt <= 3; attempt++) {
        const { error } = await storage.upload(key, data, { upsert: true, contentType })
        if (!error) {
          ok = true
          break
        }
        lastErr = error.message
        await new Promise((r) => setTimeout(r, 400 * attempt))
      }

      if (ok) {
        uploaded++
        if (uploaded % 200 === 0 || uploaded === pending.length) {
          const secs = ((Date.now() - startedAt) / 1000).toFixed(1)
          console.log(`[storage:${prefix}] ${uploaded}/${pending.length} uploaded (${secs}s)`)
        }
      } else {
        failed++
        failures.push(`${name}: ${lastErr}`)
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker))
  if (failed > 0) {
    console.error(`[storage:${prefix}] ${failed} files failed:\n${failures.slice(0, 20).join('\n')}`)
    throw new Error(`${failed} media uploads failed`)
  }
  console.log(`[storage:${prefix}] Done: ${uploaded} uploaded.`)
}

async function main() {
  const skipMedia = process.argv.includes('--db-only')
  const skipDb = process.argv.includes('--media-only')

  const pgUrl = process.env.POSTGRES_URL_NON_POOLING ?? process.env.POSTGRES_URL ?? process.env.DATABASE_URL
  const supabaseUrl = process.env.SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY

  if (!skipDb && !pgUrl) throw new Error('Missing POSTGRES_URL_NON_POOLING / POSTGRES_URL.')
  if (!skipMedia && (!supabaseUrl || !serviceRoleKey)) throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.')

  const dataDir = process.env.DATA_DIR ?? join(process.cwd(), 'data')
  const dbPath = join(dataDir, 'learning-system.db')

  if (!skipDb) {
    if (!existsSync(dbPath)) throw new Error(`Local SQLite database not found at ${dbPath}`)
    const sqlite = openDb(dbPath)
    const pg = openPgDb(pgUrl!)
    try {
      console.log('[db] Ensuring Postgres schema...')
      await ensurePgSchema(pg)

      for (const spec of TABLES) {
        const { src, dst } = await migrateTable(sqlite, pg, spec)
        console.log(`[db] ${spec.name.padEnd(14)} sqlite=${String(src).padStart(5)}  postgres=${String(dst).padStart(5)}`)
        if (dst < src) {
          throw new Error(`Row count mismatch on ${spec.name}: sqlite=${src}, postgres=${dst}`)
        }
      }
      console.log('[db] Database migration complete!')
    } finally {
      await sqlite.close()
      await pg.close()
    }
  }

  if (!skipMedia) {
    await migrateFolder(supabaseUrl!, serviceRoleKey!, join(dataDir, 'media'), 'media')
    await migrateFolder(supabaseUrl!, serviceRoleKey!, join(dataDir, 'visuals'), 'visuals')
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
