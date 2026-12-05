import { strFromU8, unzipSync } from 'fflate'
import { extractText, getDocumentProxy } from 'unpdf'
import { posix } from 'node:path'
import type { DB } from './db.ts'
import { tx } from './db.ts'
import { createDeck } from './decks.ts'

export type Section = { title: string; text: string }
export type Parsed = { title: string; author: string; format: 'epub' | 'pdf' | 'text'; sections: Section[] }

const LOCKED = 'This file is locked by the store it came from, and this app does not unlock books. Use a copy without a lock, your exported notes, or the paper edition.'

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '\u2014', ndash: '\u2013', hellip: '\u2026', lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d', copy: '\u00a9' }

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
    }
    return ENTITIES[e.toLowerCase()] ?? all
  })
}

/** Book markup to plain paragraphs separated by blank lines. */
export function htmlToText(html: string): string {
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html
  const text = body
    .replace(/<(script|style|head|svg|nav)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|blockquote|tr|section|article|figcaption|pre)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
  return tidy(decodeEntities(text))
}

function tidy(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1]
const tagText = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'i'))
  return m ? tidy(decodeEntities(m[1].replace(/<[^>]+>/g, ''))) : ''
}

function parseEpub(bytes: Uint8Array): Parsed {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes)
  } catch {
    throw new Error('That file could not be opened as an EPUB.')
  }
  const read = (path: string) => (files[path] ? strFromU8(files[path]) : null)
  if (files['META-INF/rights.xml']) throw new Error(LOCKED)
  const enc = read('META-INF/encryption.xml')
  // Fonts may be obfuscated in an unlocked book; encrypted text means a store lock.
  if (enc && /<(?:\w+:)?CipherReference[^>]*URI\s*=\s*["'][^"']*\.(x?html?|xml)["']/i.test(enc)) throw new Error(LOCKED)
  const opfPath = attr(read('META-INF/container.xml')?.match(/<rootfile\b[^>]*>/i)?.[0] ?? '', 'full-path')
  const opf = opfPath ? read(opfPath) : null
  if (!opfPath || !opf) throw new Error('That EPUB has no table of contents the app can read.')
  const base = posix.dirname(opfPath)
  const resolve = (href: string) => posix.normalize(posix.join(base, decodeURIComponent(href.split('#')[0])))

  const manifest = new Map<string, { href: string; type: string }>()
  for (const tag of opf.match(/<(?:\w+:)?item\b[^>]*>/gi) ?? []) {
    const id = attr(tag, 'id')
    const href = attr(tag, 'href')
    if (id && href) manifest.set(id, { href, type: attr(tag, 'media-type') ?? '' })
  }
  // Chapter names from the table of contents (EPUB 2 "ncx" or EPUB 3 "nav").
  const names = new Map<string, string>()
  for (const item of manifest.values()) {
    const doc = /ncx/.test(item.type) || /nav/i.test(item.href) ? read(resolve(item.href)) : null
    if (!doc) continue
    const dir = posix.dirname(resolve(item.href))
    const add = (href: string, label: string) => {
      const path = posix.normalize(posix.join(dir, decodeURIComponent(href.split('#')[0])))
      const clean = tidy(decodeEntities(label.replace(/<[^>]+>/g, '')))
      if (clean && !names.has(path)) names.set(path, clean)
    }
    for (const m of doc.matchAll(/<navPoint\b[\s\S]*?<text>([\s\S]*?)<\/text>[\s\S]*?<content\b[^>]*src\s*=\s*["']([^"']+)["']/gi)) add(m[2], m[1])
    for (const m of doc.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) add(m[1], m[2])
  }

  const sections: Section[] = []
  for (const tag of opf.match(/<(?:\w+:)?itemref\b[^>]*>/gi) ?? []) {
    const item = manifest.get(attr(tag, 'idref') ?? '')
    if (!item) continue
    const path = resolve(item.href)
    const html = read(path)
    if (!html) continue
    const text = htmlToText(html)
    if (text.length < 200) continue // covers, blank pages
    const heading = html.match(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i)
    const title = names.get(path) || (heading ? tidy(decodeEntities(heading[1].replace(/<[^>]+>/g, ' '))) : '') || `Part ${sections.length + 1}`
    sections.push({ title: title.slice(0, 120), text })
  }
  if (!sections.length) throw new Error('No readable text was found in that EPUB.')
  return { title: tagText(opf, 'title'), author: tagText(opf, 'creator'), format: 'epub', sections }
}

async function parsePdf(bytes: Uint8Array): Promise<Parsed> {
  let pages: string[]
  let title = ''
  let author = ''
  try {
    const doc = await getDocumentProxy(bytes)
    const meta = (await doc.getMetadata().catch(() => null))?.info as { Title?: string; Author?: string } | undefined
    title = meta?.Title?.trim() ?? ''
    author = meta?.Author?.trim() ?? ''
    pages = (await extractText(doc, { mergePages: false })).text
  } catch (e) {
    if (/password/i.test(String((e as Error)?.name) + String((e as Error)?.message))) throw new Error(LOCKED)
    throw new Error('That file could not be opened as a PDF.')
  }
  // Lines in a PDF end where the page was narrow, not where the author paused: join them back into paragraphs.
  const clean = pages.map((p) => tidy(p).replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2').replace(/([^\n])\n(?!\n)/g, '$1 '))
  const total = clean.reduce((a, p) => a + p.length, 0)
  if (total < 500) throw new Error('This PDF holds pictures of pages, not text. Reading photographed pages comes in the next phase.')
  // A PDF has no dependable chapters, so it is kept in runs of about ten pages.
  const sections: Section[] = []
  for (let i = 0; i < clean.length; i += 10) {
    const text = clean.slice(i, i + 10).filter(Boolean).join('\n\n')
    if (text.length >= 200) sections.push({ title: clean.length - i === 1 ? `Page ${i + 1}` : `Pages ${i + 1}\u2013${Math.min(i + 10, clean.length)}`, text })
  }
  return { title, author, format: 'pdf', sections }
}

function parseText(bytes: Uint8Array): Parsed {
  const text = tidy(new TextDecoder().decode(bytes))
  if (text.length < 200) throw new Error('That file has almost no text in it.')
  // Markdown headings or "Chapter N" lines start a new section.
  const parts = text.split(/\n(?=(?:#{1,2} |(?:chapter|cap[ií]tulo) +[\divxlc]+\b))/i)
  const sections = parts
    .map((p, i) => ({ title: (/^(#{1,2} |chapter|cap[ií]tulo)/i.test(p) ? p.split('\n')[0].replace(/^#+ /, '') : `Part ${i + 1}`).slice(0, 120), text: p.trim() }))
    .filter((s) => s.text.length >= 200)
  return { title: '', author: '', format: 'text', sections: sections.length ? sections : [{ title: 'Text', text }] }
}

export async function parseBook(filename: string, bytes: Uint8Array): Promise<Parsed> {
  const ext = filename.toLowerCase().split('.').pop() ?? ''
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b
  const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46
  let parsed: Parsed
  if (ext === 'epub' || (isZip && ext !== 'docx')) parsed = parseEpub(bytes)
  else if (ext === 'pdf' || isPdf) parsed = await parsePdf(bytes)
  else if (ext === 'txt' || ext === 'md') parsed = parseText(bytes)
  else if (['azw', 'azw3', 'kfx', 'mobi', 'aax', 'aaxc'].includes(ext)) throw new Error(LOCKED)
  else throw new Error('Use an EPUB, PDF, or plain text file.')
  const fallback = filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
  return { ...parsed, title: parsed.title || fallback || 'Untitled' }
}

/**
 * Some EPUBs cut a chapter in pieces and name the later ones by page number. They are shown as parts of
 * the chapter before them. A book whose chapters really are numbered has mostly such titles and is left alone.
 */
export function nameParts(titles: string[]): string[] {
  const page = (t: string) => /^\d{1,4}$/.test(t.trim())
  if (titles.filter(page).length * 4 > titles.length) return titles
  let base = ''
  let n = 1
  return titles.map((t) => {
    if (page(t) && base) return `${base} (part ${++n})`
    base = t
    n = 1
    return t
  })
}

export async function saveBook(db: DB, p: Parsed, now = Date.now()): Promise<number> {
  return tx(db, async (db) => {
    const chars = p.sections.reduce((a, s) => a + s.text.length, 0)
    const id = await db.insert('INSERT INTO books(title, author, format, chars, created_at) VALUES(?,?,?,?,?)', p.title, p.author, p.format, chars, now)
    const titles = nameParts(p.sections.map((s) => s.title))
    for (let i = 0; i < p.sections.length; i++) {
      await db.run('INSERT INTO sections(book_id, ord, title, text) VALUES(?,?,?,?)', id, i, titles[i], p.sections[i].text)
    }
    return id
  })
}

export type BookRow = { id: number; title: string; author: string; format: string; chars: number; created_at: number }

export async function listBooks(db: DB) {
  const [books, counts, links, started] = await Promise.all([
    db.all<BookRow>('SELECT * FROM books ORDER BY LOWER(title), title'),
    db.all<{ book_id: number; n: number }>('SELECT book_id, COUNT(*) AS n FROM sections GROUP BY book_id'),
    db.all<{ book_id: number; id: number; name: string }>('SELECT db.book_id, d.id, d.name FROM deck_books db JOIN decks d ON d.id = db.deck_id ORDER BY LOWER(d.name), d.name'),
    db.all<{ book_id: number; step: string }>('SELECT book_id, step FROM orientations ORDER BY created_at'),
  ])
  return books.map((b) => ({
    id: b.id,
    title: b.title,
    author: b.author,
    format: b.format,
    words: Math.round(b.chars / 6),
    sections: counts.find((c) => c.book_id === b.id)?.n ?? 0,
    // Where the learner stands with it: not started, part way through starting, or reading.
    stage: stageOf(started.filter((s) => s.book_id === b.id).map((s) => s.step)),
    decks: links.filter((l) => l.book_id === b.id).map((l) => ({ id: l.id, name: l.name })),
  }))
}

function stageOf(steps: string[]): 'new' | 'starting' | 'reading' {
  return steps.includes('done') ? 'reading' : steps.length ? 'starting' : 'new'
}

/** The deck to open a book in: where it was started, else where it is linked, else one made for it. */
export async function bookDeck(db: DB, bookId: number): Promise<number> {
  const book = await db.get<{ title: string }>('SELECT title FROM books WHERE id = ?', bookId)
  if (!book) throw new Error('That book is not in the library.')
  const row = await db.get<{ id: number }>(
    "SELECT l.deck_id AS id FROM deck_books l LEFT JOIN orientations o ON o.deck_id = l.deck_id AND o.book_id = l.book_id WHERE l.book_id = ? ORDER BY CASE WHEN o.id IS NULL THEN 1 ELSE 0 END, CASE WHEN o.step <> 'done' THEN 1 ELSE 0 END, l.linked_at LIMIT 1",
    bookId,
  )
  if (row) return row.id
  const deckId = await createDeck(db, book.title)
  await setDeckBooks(db, deckId, [bookId])
  return deckId
}

/** Replace the set of books linked to a deck, keeping the reading position of those that stay. */
export async function setDeckBooks(db: DB, deckId: number, bookIds: number[], now = Date.now()): Promise<void> {
  const want = [...new Set(bookIds)]
  for (const id of want) if (!(await db.get('SELECT 1 FROM books WHERE id = ?', id))) throw new Error('One of those books is no longer in the library.')
  await tx(db, async (db) => {
    const have = (await db.all<{ book_id: number }>('SELECT book_id FROM deck_books WHERE deck_id = ?', deckId)).map((r) => r.book_id)
    for (const id of have) if (!want.includes(id)) await db.run('DELETE FROM deck_books WHERE deck_id = ? AND book_id = ?', deckId, id)
    for (let i = 0; i < want.length; i++) {
      const id = want[i]
      if (!have.includes(id)) await db.run('INSERT INTO deck_books(deck_id, book_id, linked_at) VALUES(?,?,?)', deckId, id, now + i)
    }
  })
}

export async function deckBooks(db: DB, deckId: number) {
  return db.all<{ id: number; title: string; author: string; cursor_ord: number; cursor_char: number; sections: number }>(
    'SELECT b.id, b.title, b.author, db.cursor_ord, db.cursor_char, (SELECT COUNT(*) FROM sections s WHERE s.book_id = b.id) AS sections FROM deck_books db JOIN books b ON b.id = db.book_id WHERE db.deck_id = ? ORDER BY db.linked_at',
    deckId,
  )
}
