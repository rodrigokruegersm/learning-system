import { serve } from '@hono/node-server'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.ts'
import { openDb } from './db.ts'
import { failStale } from './marks.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = process.env.LS_DATA_DIR ? resolve(process.env.LS_DATA_DIR) : join(root, 'data')
const production = process.env.NODE_ENV === 'production'
const dist = join(root, 'dist')
const port = Number(process.env.PORT) || (production ? 4318 : 4319)

const db = openDb(join(dataDir, 'learning-system.db'))
await failStale(db)
const app = createApp({ db, mediaDir: join(dataDir, 'media'), distDir: production && existsSync(dist) ? dist : undefined })

// Only this computer can reach the app.
serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(production ? `Learning System is running at http://localhost:${port}` : `API on http://localhost:${port}`)
})
