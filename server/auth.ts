import { createHmac, timingSafeEqual } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

export const SESSION_COOKIE = 'ls_session'
const SESSION_TTL_SEC = 60 * 60 * 24 * 30 // 30 days

export type AuthConfig = {
  supabaseUrl: string
  supabaseAnonKey: string
  jwtSecret: string
  allowedEmail?: string
}

export type Session = {
  sub: string
  email: string
  exp: number
}

function sign(payloadB64: string, secret: string): string {
  return createHmac('sha256', secret).update(payloadB64).digest('base64url')
}

export function createSessionToken(session: Omit<Session, 'exp'>, secret: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const payload: Session = { ...session, exp: nowSec + SESSION_TTL_SEC }
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  return `${b64}.${sign(b64, secret)}`
}

export function verifySessionToken(token: string | undefined, secret: string, nowSec = Math.floor(Date.now() / 1000)): Session | null {
  if (!token) return null
  const dot = token.indexOf('.')
  if (dot <= 0) return null
  const b64 = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  const expected = sign(b64, secret)
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    const parsed = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8')) as Session
    if (!parsed?.sub || !parsed?.email || typeof parsed.exp !== 'number' || parsed.exp <= nowSec) return null
    return parsed
  } catch {
    return null
  }
}

export function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim())
  }
  return undefined
}

export function buildSessionCookie(token: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SEC}${secure ? '; Secure' : ''}`
}

export function clearSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`
}

export async function loginWithSupabase(cfg: AuthConfig, email: string, password: string): Promise<{ sub: string; email: string }> {
  const cleanEmail = email.trim().toLowerCase()
  if (!cleanEmail || !password) throw new Error('Enter your email and password.')
  if (cfg.allowedEmail && cleanEmail !== cfg.allowedEmail.trim().toLowerCase()) {
    throw new Error('That account does not have access to this library.')
  }
  const client = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await client.auth.signInWithPassword({ email: cleanEmail, password })
  if (error || !data.user) throw new Error('Invalid email or password.')
  return { sub: data.user.id, email: data.user.email ?? cleanEmail }
}

function allowed(cfg: AuthConfig, email: string): string {
  const cleanEmail = email.trim().toLowerCase()
  if (!cleanEmail) throw new Error('Enter your email.')
  if (cfg.allowedEmail && cleanEmail !== cfg.allowedEmail.trim().toLowerCase()) {
    throw new Error('That account does not have access to this library.')
  }
  return cleanEmail
}

function anonClient(cfg: AuthConfig) {
  return createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false } })
}

/** Emails a one-time sign-in code. Never creates an account: only an existing user gets a code. */
export async function sendEmailCode(cfg: AuthConfig, email: string): Promise<{ email: string }> {
  const cleanEmail = allowed(cfg, email)
  const { error } = await anonClient(cfg).auth.signInWithOtp({ email: cleanEmail, options: { shouldCreateUser: false } })
  if (error) {
    if (error.status === 429 || /rate limit|security purposes/i.test(error.message)) {
      throw new Error('Too many codes were requested. Wait a few minutes and try again, or use your password.')
    }
    if (/signups not allowed|not found/i.test(error.message)) throw new Error('That account does not have access to this library.')
    throw new Error('Could not send the code. Try again in a moment.')
  }
  return { email: cleanEmail }
}

export async function loginWithEmailCode(cfg: AuthConfig, email: string, code: string): Promise<{ sub: string; email: string }> {
  const cleanEmail = allowed(cfg, email)
  const token = code.replace(/\D/g, '')
  if (token.length < 6 || token.length > 10) throw new Error('Enter the code from the email.')
  const { data, error } = await anonClient(cfg).auth.verifyOtp({ email: cleanEmail, token, type: 'email' })
  if (error || !data.user) throw new Error('That code is wrong or has expired. Ask for a new one.')
  return { sub: data.user.id, email: data.user.email ?? cleanEmail }
}
