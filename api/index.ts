import { waitUntil } from '@vercel/functions'
import { handle } from 'hono/vercel'
import { createApp } from '../server/app.ts'
import { openPgDb } from '../server/db.ts'
import { createSupabaseFileStore } from '../server/storage.ts'

const connectionString = process.env.POSTGRES_URL ?? process.env.POSTGRES_PRISMA_URL ?? process.env.DATABASE_URL
if (!connectionString) throw new Error('Missing POSTGRES_URL environment variable.')

const supabaseUrl = process.env.SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY
const anonKey = process.env.SUPABASE_ANON_KEY ?? process.env.SUPABASE_PUBLISHABLE_KEY
const jwtSecret = process.env.SUPABASE_JWT_SECRET

if (!supabaseUrl || !serviceRoleKey) throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.')

const db = openPgDb(connectionString)
const store = createSupabaseFileStore(supabaseUrl, serviceRoleKey)
const auth = anonKey && jwtSecret
  ? {
      supabaseUrl,
      supabaseAnonKey: anonKey,
      jwtSecret,
      allowedEmail: process.env.ALLOWED_EMAIL,
    }
  : undefined

const app = createApp({
  db,
  store,
  auth,
  draw: null,
  background: (p) => waitUntil(p),
})

export const GET = handle(app)
export const POST = handle(app)
export const PATCH = handle(app)
export const PUT = handle(app)
export const DELETE = handle(app)
export const OPTIONS = handle(app)
export const HEAD = handle(app)
