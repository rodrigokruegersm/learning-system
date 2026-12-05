import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export const MIME: Record<string, string> = {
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

export function mimeOf(name: string): string {
  return MIME[extname(name).toLowerCase()] ?? 'application/octet-stream'
}

export interface FileStore {
  readonly kind: 'local' | 'supabase'
  readonly visualsDir?: string
  getMediaResponse(name: string): Promise<Response | null>
  getVisualBytes(name: string): Promise<Uint8Array | null>
  getVisualText(name: string): Promise<string | null>
  putVisual(name: string, data: Uint8Array | string, contentType?: string): Promise<void>
  deleteVisual(name: string): Promise<void>
  copyVisualToMedia(visualName: string, mediaName: string): Promise<boolean>
  createUploadUrl?(filename: string): Promise<{ path: string; signedUrl: string; token: string }>
  downloadUpload?(path: string): Promise<Uint8Array>
  deleteUpload?(path: string): Promise<void>
}

export function createLocalFileStore(mediaDir: string, visualsDir: string): FileStore {
  return {
    kind: 'local',
    visualsDir,
    async getMediaResponse(name: string): Promise<Response | null> {
      const p = join(mediaDir, basename(name))
      if (!existsSync(p) || !statSync(p).isFile()) return null
      const ext = extname(p).toLowerCase()
      return new Response(readFileSync(p), {
        headers: {
          ...(ext === '.svg' ? { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" } : {}),
          'content-type': MIME[ext] ?? 'application/octet-stream',
          'cache-control': 'max-age=3600',
        },
      })
    },
    async getVisualBytes(name: string): Promise<Uint8Array | null> {
      const p = join(visualsDir, basename(name))
      if (!existsSync(p) || !statSync(p).isFile()) return null
      return new Uint8Array(readFileSync(p))
    },
    async getVisualText(name: string): Promise<string | null> {
      const p = join(visualsDir, basename(name))
      if (!existsSync(p) || !statSync(p).isFile()) return null
      return readFileSync(p, 'utf8')
    },
    async putVisual(name: string, data: Uint8Array | string): Promise<void> {
      mkdirSync(visualsDir, { recursive: true })
      writeFileSync(join(visualsDir, basename(name)), data)
    },
    async deleteVisual(name: string): Promise<void> {
      rmSync(join(visualsDir, basename(name)), { force: true })
    },
    async copyVisualToMedia(visualName: string, mediaName: string): Promise<boolean> {
      const src = join(visualsDir, basename(visualName))
      if (!existsSync(src)) return false
      mkdirSync(mediaDir, { recursive: true })
      copyFileSync(src, join(mediaDir, basename(mediaName)))
      return true
    },
  }
}

export function encodeStorageKey(prefix: string, name: string): string {
  // Supabase Storage keys allow ASCII safe chars; base64url-encoding non-ASCII/special filenames avoids invalid-key errors while remaining deterministic.
  const base = basename(name)
  if (/^[a-zA-Z0-9._-]+$/.test(base)) return `${prefix}/${base}`
  return `${prefix}/b64_${Buffer.from(base, 'utf8').toString('base64url')}${extname(base).toLowerCase().replace(/[^a-z0-9.]/g, '')}`
}

export function createSupabaseFileStore(supabaseUrl: string, serviceRoleKey: string, bucket = 'learning-media'): FileStore {
  const client: SupabaseClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const storage = client.storage.from(bucket)

  return {
    kind: 'supabase',
    async getMediaResponse(name: string): Promise<Response | null> {
      const key = encodeStorageKey('media', name)
      const { data, error } = await storage.createSignedUrl(key, 3600)
      if (error || !data?.signedUrl) return null
      return new Response(null, {
        status: 302,
        headers: {
          location: data.signedUrl,
          'cache-control': 'private, max-age=3000',
        },
      })
    },
    async getVisualBytes(name: string): Promise<Uint8Array | null> {
      const key = encodeStorageKey('visuals', name)
      const { data, error } = await storage.download(key)
      if (error || !data) return null
      return new Uint8Array(await data.arrayBuffer())
    },
    async getVisualText(name: string): Promise<string | null> {
      const bytes = await this.getVisualBytes(name)
      return bytes ? new TextDecoder().decode(bytes) : null
    },
    async putVisual(name: string, data: Uint8Array | string, contentType?: string): Promise<void> {
      const key = encodeStorageKey('visuals', name)
      const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data)
      const { error } = await storage.upload(key, buf, {
        upsert: true,
        contentType: contentType ?? mimeOf(name),
      })
      if (error) throw new Error(`Could not save visual: ${error.message}`)
    },
    async deleteVisual(name: string): Promise<void> {
      const key = encodeStorageKey('visuals', name)
      await storage.remove([key])
    },
    async copyVisualToMedia(visualName: string, mediaName: string): Promise<boolean> {
      const bytes = await this.getVisualBytes(visualName)
      if (!bytes) return false
      const key = encodeStorageKey('media', mediaName)
      const { error } = await storage.upload(key, Buffer.from(bytes), {
        upsert: true,
        contentType: mimeOf(mediaName),
      })
      return !error
    },
    async createUploadUrl(filename: string) {
      const ext = extname(filename).toLowerCase().replace(/[^a-z0-9.]/g, '')
      const path = `uploads/${randomUUID()}${ext}`
      const { data, error } = await storage.createSignedUploadUrl(path)
      if (error || !data) throw new Error(`Could not prepare upload: ${error?.message ?? 'unknown error'}`)
      return { path: data.path, signedUrl: data.signedUrl, token: data.token }
    },
    async downloadUpload(path: string): Promise<Uint8Array> {
      if (!path.startsWith('uploads/')) throw new Error('Invalid upload path.')
      const { data, error } = await storage.download(path)
      if (error || !data) throw new Error('Could not read uploaded book file.')
      return new Uint8Array(await data.arrayBuffer())
    },
    async deleteUpload(path: string): Promise<void> {
      if (!path.startsWith('uploads/')) return
      await storage.remove([path])
    },
  }
}
