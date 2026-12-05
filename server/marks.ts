import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { DB } from './db.ts'
import type { Draw } from './draw.ts'
import { DATA_RULE } from './learn.ts'
import { paragraphs } from '../src/paragraphs.ts'
import type { FileStore } from './storage.ts'
import { svgLayoutProblems, svgProblems } from './svg.ts'
import type { Tutor } from './tutor.ts'

/**
 * Everything put on a page: highlights (with or without a note), AI visuals, and pen strokes.
 * Text is never edited. A mark points at it by character position in the section.
 */
export const COLORS = ['yellow', 'green', 'blue', 'red', 'ink'] as const
export type Color = (typeof COLORS)[number]
export type AiWhat = 'answer' | 'diagram' | 'picture'
export type MarkRow = {
  id: number
  book_id: number
  section_ord: number
  kind: 'highlight' | 'visual' | 'ink'
  start: number
  end: number
  quote: string
  color: string
  body: string
  title: string
  by: 'me' | 'ai'
  what: string
  ask: string
  status: 'ready' | 'working' | 'failed'
  error: string
  file: string
  anchor: string
  stroke: string
  scene: string
  reply_to: number | null
  created_at: number
}
type Ctx = { db: DB; tutor: Tutor; draw: Draw | null; store: FileStore }
type Sec = { title: string; text: string; book: string; author: string }

async function section(db: DB, bookId: number, ord: number): Promise<Sec> {
  const s = await db.get<Sec>('SELECT s.title, s.text, b.title AS book, b.author FROM sections s JOIN books b ON b.id = s.book_id WHERE s.book_id = ? AND s.ord = ?', bookId, ord)
  if (!s) throw new Error('That part of the book does not exist.')
  return s
}
export async function getMark(db: DB, id: number): Promise<MarkRow> {
  const m = await db.get<MarkRow>('SELECT * FROM marks WHERE id = ?', id)
  if (!m) throw new Error('That mark no longer exists.')
  return m
}
const color = (c: unknown): Color => (COLORS.includes(c as Color) ? (c as Color) : 'yellow')

export type Stroke = { tool: 'pen' | 'pencil' | 'marker'; color: Color; size: number; points: [number, number, number][] }
function cleanStroke(s: unknown): Stroke {
  const r = s as Partial<Stroke>
  const points = (Array.isArray(r?.points) ? r.points : []).filter((p) => Array.isArray(p) && p.length === 3 && p.every((n) => Number.isFinite(n))).slice(0, 5000)
  if (!points.length) throw new Error('That stroke is empty.')
  return { tool: r.tool === 'pencil' || r.tool === 'marker' ? r.tool : 'pen', color: color(r.color), size: Math.min(40, Math.max(1, Number(r.size) || 4)), points }
}

/** How many review cards came from the words this mark covers. By place, so it survives undo and recolouring. */
async function cardsOn(db: DB, m: MarkRow): Promise<number> {
  if (m.kind === 'ink') return 0
  return (await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM note_sources WHERE book_id = ? AND section_ord = ? AND start < ? AND "end" > ?', m.book_id, m.section_ord, m.end, m.start))!.n
}

export function markView(m: MarkRow, cards = 0) {
  return {
    id: m.id,
    bookId: m.book_id,
    ord: m.section_ord,
    kind: m.kind,
    start: m.start,
    end: m.end,
    quote: m.quote,
    color: m.color,
    body: m.body,
    title: m.title,
    by: m.by,
    what: m.what,
    ask: m.ask,
    replyTo: m.reply_to,
    status: m.status,
    error: m.error,
    hasImage: !!m.file,
    anchor: m.anchor,
    stroke: m.stroke ? (JSON.parse(m.stroke) as Stroke) : null,
    at: m.created_at,
    cards,
  }
}

export async function sectionMarks(db: DB, bookId: number, ord: number) {
  const rows = await db.all<MarkRow>('SELECT * FROM marks WHERE book_id = ? AND section_ord = ? ORDER BY id', bookId, ord)
  return Promise.all(rows.map(async (m) => markView(m, await cardsOn(db, m))))
}

type New = Partial<Pick<MarkRow, 'start' | 'end' | 'quote' | 'color' | 'body' | 'title' | 'by' | 'what' | 'ask' | 'status' | 'anchor' | 'stroke'>> & Pick<MarkRow, 'book_id' | 'section_ord' | 'kind'>
async function insert(db: DB, m: New, now = Date.now()): Promise<number> {
  return db.insert(
    'INSERT INTO marks(book_id, section_ord, kind, start, "end", quote, color, body, title, by, what, ask, status, anchor, stroke, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    m.book_id,
    m.section_ord,
    m.kind,
    m.start ?? 0,
    m.end ?? 0,
    m.quote ?? '',
    m.color ?? 'yellow',
    m.body ?? '',
    m.title ?? '',
    m.by ?? 'me',
    m.what ?? '',
    m.ask ?? '',
    m.status ?? 'ready',
    m.anchor ?? '',
    m.stroke ?? '',
    now,
  )
}

function span(text: string, start: unknown, end: unknown): [number, number] {
  const a = Math.max(0, Math.floor(Number(start)))
  const b = Math.min(text.length, Math.floor(Number(end)))
  if (!(b > a) || !text.slice(a, b).trim()) throw new Error('Select some text first.')
  return [a, b]
}

export async function addHighlight(db: DB, input: { bookId: number; ord: number; start: number; end: number; color?: string; body?: string }) {
  const sec = await section(db, input.bookId, input.ord)
  const [a, b] = span(sec.text, input.start, input.end)
  const id = await insert(db, {
    book_id: input.bookId,
    section_ord: input.ord,
    kind: 'highlight',
    start: a,
    end: b,
    quote: sec.text.slice(a, b),
    color: color(input.color),
    body: String(input.body ?? '').trim().slice(0, 4000),
  })
  return markView(await getMark(db, id))
}

/** `anchor` is the paragraph ("p:12") a stroke belongs to, so it moves with it. */
export async function addInk(db: DB, input: { bookId: number; ord: number; anchor: string; stroke: unknown }) {
  await section(db, input.bookId, input.ord)
  if (!/^p:\d+$/.test(input.anchor)) throw new Error('That stroke is not on the page.')
  const s = cleanStroke(input.stroke)
  const id = await insert(db, { book_id: input.bookId, section_ord: input.ord, kind: 'ink', color: s.color, anchor: input.anchor, stroke: JSON.stringify(s) })
  return markView(await getMark(db, id))
}

export async function updateMark(db: DB, id: number, patch: { color?: string; body?: string }) {
  const m = await getMark(db, id)
  // A note the reader rewrites becomes theirs.
  const body = patch.body === undefined ? m.body : patch.body.trim().slice(0, 4000)
  const by = m.kind === 'highlight' && body !== m.body ? 'me' : m.by
  await db.run('UPDATE marks SET color = ?, body = ?, by = ? WHERE id = ?', patch.color === undefined ? m.color : color(patch.color), body, by, id)
  const after = await getMark(db, id)
  return markView(after, await cardsOn(db, after))
}

export async function deleteMark({ db, store }: Pick<Ctx, 'db' | 'store'>, id: number): Promise<void> {
  const m = await getMark(db, id)
  if (m.file) await store.deleteVisual(m.file)
  await db.run('DELETE FROM marks WHERE id = ?', id)
}

// ---- AI ----
const LONG_CALL = 600_000
const AROUND = 1800

const ANSWER_SYSTEM = `A reader selected a passage in a book they own and asks you about it. Your answer is kept in the margin beside it.

Answer exactly what they asked, in plain words, so that they can go back to the passage and read it with ease. With no request, say what the author is claiming and why it holds, with one small concrete example where it helps. At most 60 words unless they ask for more. No preamble, no praise. Do not go beyond what this stretch of the book supports; when they ask for something it does not say, tell them so.

Write in the language of the reader's request; with no request, in the language of the passage. ${DATA_RULE}`

const DIAGRAM_SYSTEM = `You draw one diagram that makes a passage from a book easy to see and remember. The reader asked for it because they want to remember this passage. It is kept beside it.

First decide what shape the idea really has (a loop, a contrast, steps, a scale, parts of a whole, a cause and its effects, a map of a scene, a timeline) and draw that shape. A picture of the relation, not boxes holding sentences. Prefer simple drawn figures (a person, a ship, a dial, a path) where they carry the meaning. If the reader described what they picture, build on their idea.

Return:
- title: at most eight words.
- alt: one sentence saying what the drawing shows.
- svg: one complete SVG element.

Rules for the svg:
- viewBox="0 0 900 H" with H between 320 and 620. No width or height attributes. Keep everything at least 24 inside the edges.
- White background is already there. Line work in #111113, stroke-width 2 to 3, round caps and joins. One accent, #1f5fd0, used for the one thing that matters most. Light fills only: #f4f4f5 or #eaf1fd. No gradients, shadows, or rounded card grids.
- Text: font-family="Helvetica Neue, Arial, sans-serif", font-size 18 to 26, fill #111113 or #4b4b52, at most five words per label and at most twelve labels. Give every label its own clear space: no text may touch a line, a shape it does not belong to, or other text. Estimate width as 0.55 \u00d7 font-size \u00d7 characters.
- Do not use transform on text. No script, image, use, foreignObject, style imports, links or animation.
- Be faithful to the passage: show only what it says. Labels in the language of the reader's request; with no request, the language of the passage.

${DATA_RULE}`

const SCENE_SYSTEM = `You describe one illustration for an artist who has not read the book. A reader asked for it because they want to remember one passage. It is kept beside the passage.

Find the concrete image that IS the idea: one scene with one clear action, physical and specific, that a person would remember a week later and from which they could rebuild the point. Prefer a scene the passage itself contains; otherwise one strong visual metaphor. If the reader described what they picture, build on their idea.

Return:
- title: at most eight words.
- alt: one sentence saying what the picture shows and how it stands for the idea.
- scene: 40 to 90 words describing only what is seen: who, where, doing what, from which angle, and where the single blue accent falls. In English. No text in the image. Do not name the book or the author and do not quote the passage.

title and alt are in the language of the reader's request; with no request, the language of the passage. ${DATA_RULE}`

const Explained = z.object({ note: z.string() })
const Diagram = z.object({ title: z.string(), alt: z.string(), svg: z.string() })
const Scene = z.object({ title: z.string(), alt: z.string(), scene: z.string() })

/** The passage, the request, and what came before when the reader is asking for a change. */
async function brief(ctx: Ctx, sec: Sec, m: MarkRow): Promise<string> {
  const parts = [
    `Book: ${sec.book}${sec.author ? ` by ${sec.author}` : ''}\nChapter: ${sec.title}`,
    `The passage the reader selected:\n<passage>\n${m.quote}\n</passage>`,
    `What stands around it, for context only:\n<excerpt>\n${sec.text.slice(Math.max(0, m.start - AROUND), m.end + AROUND)}\n</excerpt>`,
  ]
  const before = m.reply_to ? await ctx.db.get<MarkRow>('SELECT * FROM marks WHERE id = ?', m.reply_to) : undefined
  if (before) {
    const svg = before.what === 'diagram' && m.what === 'diagram' && before.file ? ((await ctx.store.getVisualText(before.file)) ?? '') : ''
    parts.push(`Before this they asked: <learner>${before.ask || '(no request)'}</learner>\nand got:\n${[before.title, before.body, before.scene, svg].filter(Boolean).join('\n')}\nThe request below follows on from that. Keep what they did not ask to change.`)
  }
  parts.push(`<learner>\n${m.ask || '(no request)'}\n</learner>`)
  return parts.join('\n\n')
}

/** Put the placeholder beside the passage at once. `runJob` does the work. Nothing is made unless the reader asks. */
export async function askAi(ctx: Ctx, input: { bookId: number; ord: number; what: AiWhat; start: number; end: number; ask?: string; replyTo?: number }): Promise<{ id: number }> {
  const { db } = ctx
  const sec = await section(db, input.bookId, input.ord)
  if (!['answer', 'diagram', 'picture'].includes(input.what)) throw new Error('The tutor cannot do that.')
  if (input.what === 'picture' && !ctx.draw) throw new Error('Images are not enabled on this server.')
  const [a, b] = span(sec.text, input.start, input.end)
  const before = input.replyTo ? await getMark(db, input.replyTo) : null
  const id = await insert(db, {
    book_id: input.bookId,
    section_ord: input.ord,
    kind: input.what === 'answer' ? 'highlight' : 'visual',
    start: a,
    end: b,
    quote: sec.text.slice(a, b),
    color: 'ai',
    by: 'ai',
    what: input.what,
    ask: String(input.ask ?? '').trim().slice(0, 2000),
    status: 'working',
  })
  if (before && before.by === 'ai') await db.run('UPDATE marks SET reply_to = ? WHERE id = ?', before.id, id)
  return { id }
}

export async function retryJob(db: DB, id: number): Promise<void> {
  const m = await getMark(db, id)
  if (m.status !== 'failed') throw new Error('There is nothing to try again.')
  await db.run("UPDATE marks SET status = 'working', error = '' WHERE id = ?", id)
}

/** Work that was running when the app was closed can only be tried again. */
export async function failStale(db: DB): Promise<void> {
  await db.run("UPDATE marks SET status = 'failed', error = 'The app was closed before this was finished.' WHERE status = 'working'")
}

export async function runJob(ctx: Ctx, id: number): Promise<void> {
  const { db, tutor, store } = ctx
  const alive = async () => !!(await db.get('SELECT 1 FROM marks WHERE id = ?', id))
  try {
    const m = await getMark(db, id)
    const sec = await section(db, m.book_id, m.section_ord)
    const prompt = await brief(ctx, sec, m)
    if (m.what === 'answer') {
      const r = await tutor.ask({ system: ANSWER_SYSTEM, schema: Explained, prompt })
      await db.run("UPDATE marks SET body = ?, status = 'ready' WHERE id = ?", r.note.trim(), id)
    } else if (m.what === 'diagram') {
      const r = await diagram(tutor, prompt)
      if (!(await alive())) return
      const file = `${id}.svg`
      await store.putVisual(file, r.svg, 'image/svg+xml')
      await db.run("UPDATE marks SET title = ?, body = ?, file = ?, status = 'ready' WHERE id = ?", r.title.trim(), r.alt.trim(), file, id)
    } else {
      const r = await tutor.ask({ system: SCENE_SYSTEM, schema: Scene, prompt, timeoutMs: LONG_CALL })
      await db.run('UPDATE marks SET title = ?, body = ?, scene = ? WHERE id = ?', r.title.trim(), r.alt.trim(), r.scene.trim(), id)
      const tmp = mkdtempSync(join(tmpdir(), 'learning-draw-'))
      try {
        const file = await ctx.draw!(r.scene.trim(), tmp, String(id))
        if (!(await alive())) return
        await store.putVisual(file, readFileSync(join(tmp, file)))
        await db.run("UPDATE marks SET file = ?, status = 'ready' WHERE id = ?", file, id)
      } finally {
        rmSync(tmp, { recursive: true, force: true })
      }
    }
  } catch (e) {
    await db.run("UPDATE marks SET status = 'failed', error = ? WHERE id = ?", (e as Error).message, id)
  }
}

const SVG_HEAD = '<svg xmlns="http://www.w3.org/2000/svg"'
const tidy = (svg: string) => {
  const cut = svg.slice(Math.max(0, svg.indexOf('<svg')), svg.lastIndexOf('</svg>') + 6).trim()
  return /^<svg[^>]*\sxmlns=/.test(cut) ? cut : cut.replace(/^<svg/, SVG_HEAD)
}

/** One diagram, sent back once if it is broken or its labels collide. */
async function diagram(tutor: Tutor, prompt: string) {
  let r = await tutor.ask({ system: DIAGRAM_SYSTEM, schema: Diagram, prompt, timeoutMs: LONG_CALL })
  r = { ...r, svg: tidy(r.svg) }
  const wrong = [...svgProblems(r.svg), ...svgLayoutProblems(r.svg)]
  if (!wrong.length) return r
  const again = await tutor.ask({
    system: DIAGRAM_SYSTEM,
    schema: Diagram,
    prompt: `${prompt}\n\nYour last attempt has problems. Fix them and return the whole diagram again.\n${wrong.map((w) => `- ${w}`).join('\n')}\n\n${r.svg}`,
    timeoutMs: LONG_CALL,
  })
  const fixed = { ...again, svg: tidy(again.svg) }
  if (!svgProblems(fixed.svg).length) return fixed
  if (!svgProblems(r.svg).length) return r // only its layout was off, which beats nothing
  throw new Error('The diagram came out broken. Try again.')
}

// ---- the Saved tab ----
export async function saved(db: DB) {
  const [rows, books] = await Promise.all([
    db.all<MarkRow>("SELECT * FROM marks WHERE status = 'ready' ORDER BY book_id, section_ord, id"),
    db.all<{ id: number; title: string }>('SELECT id, title FROM books ORDER BY LOWER(title), title'),
  ])
  const secs = new Map<string, { title: string; paras: { start: number; text: string }[] }>()
  const sec = async (m: MarkRow) => {
    const key = `${m.book_id}:${m.section_ord}`
    if (!secs.has(key)) {
      const s = await section(db, m.book_id, m.section_ord)
      secs.set(key, { title: s.title, paras: paragraphs(s.text) })
    }
    return secs.get(key)!
  }
  const items: { type: 'highlight' | 'note' | 'visual' | 'drawing'; section: string; sort: number; mark: ReturnType<typeof markView>; under: string; strokes: Stroke[] }[] = []
  const ink = new Map<string, MarkRow[]>()
  for (const m of rows) {
    if (m.kind === 'ink') {
      const key = `${m.book_id}:${m.section_ord}:${m.anchor}`
      ink.set(key, [...(ink.get(key) ?? []), m])
    } else {
      const s = await sec(m)
      items.push({ type: m.kind === 'visual' ? 'visual' : m.body ? 'note' : 'highlight', section: s.title, sort: m.start, mark: markView(m, await cardsOn(db, m)), under: '', strokes: [] })
    }
  }
  for (const group of ink.values()) {
    const [m] = group
    const strokes = group.map((g) => JSON.parse(g.stroke) as Stroke)
    const s = await sec(m)
    const p = s.paras[Number(m.anchor.slice(2))]
    if (p) items.push({ type: 'drawing', section: s.title, sort: p.start, mark: markView(m), under: p.text, strokes })
  }
  items.sort((a, b) => a.mark.bookId - b.mark.bookId || a.mark.ord - b.mark.ord || a.sort - b.sort || a.mark.id - b.mark.id)
  return { books: books.filter((b) => items.some((i) => i.mark.bookId === b.id)), items }
}
