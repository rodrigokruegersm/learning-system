import { extname } from 'node:path'
import { z } from 'zod'
import { bookDeck } from './books.ts'
import type { DB } from './db.ts'
import { DATA_RULE, locate, normalize } from './learn.ts'
import type { MarkRow } from './marks.ts'
import { clozeNumbers, createNote } from './notes.ts'
import { FACTS } from './orient.ts'
import type { FileStore } from './storage.ts'
import type { Tutor } from './tutor.ts'

/**
 * Turning what was read into memory. The reader explains first, with the text out of sight. Only then
 * are cards offered, and they ask for the idea instead of showing the sentence again.
 */
type Ctx = { db: DB; tutor: Tutor; store: FileStore }
export type CardKind = 'idea' | 'situation' | 'exact' | 'image'
export type Proposal = { kind: CardKind; front: string; back: string; markId?: number; start: number; end: number; passage: string }
export type Point = { point: string; met: boolean; hint: string; start?: number; end?: number; passage?: string }
export type CheckInput = { bookId: number; ord: number; kind: 'passage' | 'chapter'; start?: number; end?: number; text: string; id?: number }
export type CardInput = { kind: CardKind; front: string; back: string; markId?: number; start: number; end: number }
export type Verdict = 'solid' | 'partly' | 'not_yet'

/** More than this from one chapter and reviewing becomes a chore. */
export const CHAPTER_CARDS = 5
const LONG_CALL = 600_000
const MAX_PASSAGE = 6000

const CHECK_RULES = `Judge meaning, not wording. The reader may write in Portuguese, English or a mix.
Never rewrite or improve their explanation and never give a model answer. The point is that they do the thinking. An explanation that only repeats the author's sentences is not yet an explanation.
- point: the part of the idea, in at most 12 words.
- met: whether their explanation contains it.
- hint: when it is not met, at most 20 words, a question or a pointer that sends them back to the text without supplying the answer. Empty when it is met.
- verdict: "solid" when every point is met; "not_yet" when the core is missing or the text is copied instead of explained; otherwise "partly".
Write points and hints in the reader's language.`

const CARD_RULES = `The cards are for long-term review. Each tests one thing, can be answered from this passage alone, and has an answer of at most 25 words.
- idea: front is a question that makes the reader rebuild the idea, usually "why" or "how" or "what is the difference". It never contains the answer and never asks what the author or the book says. back is the short answer.
- situation: front puts the reader in one concrete moment where this idea decides what to do, close to what they told you they want, ending in a question about what they do. back is the decision and its one-line reason. Leave both empty when the idea decides nothing or the reader reads only to know the subject.
- exact: the one sentence of the passage most worth quoting word for word, copied character for character, at most 30 words, with the one or two key words wrapped as {{c1::words}}. Leave it empty when no sentence deserves to be learnt by heart.
${FACTS}
Write idea and situation in the language of the reader's explanation, and exact in the language of the passage.`

const PASSAGE_SYSTEM = `A reader selected a passage in a book they own, put it out of sight, and explained it from memory. Check the explanation and prepare cards.

points: the one to four things a correct explanation of this passage contains, judged only from the passage.
${CHECK_RULES}

${CARD_RULES}
Aim the cards at what the explanation missed, when it missed something.
image: for a card whose front is a picture the reader had made for this passage: back states in at most 25 words the idea the picture stands for.

${DATA_RULE}`

const CHAPTER_SYSTEM = `A reader finished a chapter of a book they own, closed it, and explained its main idea from memory. Check the explanation.

points: the three to five things that carry the chapter: its main claim, the reason it holds, the distinction or step it turns on, what it asks the reader to do. Not details, examples or names.
${CHECK_RULES}
For every point also return start and end: the first and the last six to ten words of one continuous passage of 25 to 120 words in the chapter where the author makes it, copied character for character.

${DATA_RULE}`

const PROPOSE_SYSTEM = `A reader finished a chapter of a book they own, explained it from memory, and chose the passages worth remembering. Prepare cards for each passage.

${CARD_RULES}
Return one item per passage with its index. Do not let two items ask the same thing.

${DATA_RULE}`

const P = z.object({ point: z.string(), met: z.boolean(), hint: z.string() })
const Sides = z.object({ front: z.string(), back: z.string() })
const Cards = { idea: Sides, situation: Sides, exact: z.string() }
const verdict = z.enum(['solid', 'partly', 'not_yet'])
const PassageCheck = z.object({ points: z.array(P), verdict, ...Cards, image: z.object({ back: z.string() }) })
const ChapterCheck = z.object({ points: z.array(P.extend({ start: z.string(), end: z.string() })), verdict })
const Proposed = z.object({ items: z.array(z.object({ index: z.number(), ...Cards })) })

type Sec = { title: string; text: string; book: string; author: string }
async function section(db: DB, bookId: number, ord: number): Promise<Sec> {
  const s = await db.get<Sec>('SELECT s.title, s.text, b.title AS book, b.author FROM sections s JOIN books b ON b.id = s.book_id WHERE s.book_id = ? AND s.ord = ?', bookId, ord)
  if (!s) throw new Error('That part of the book does not exist.')
  return s
}
type RecallRow = { id: number; book_id: number; section_ord: number; kind: 'passage' | 'chapter'; start: number; end: number; explanation: string; verdict: Verdict; points: string; tries: number; done_at: number | null }
async function getRecall(db: DB, id: number): Promise<RecallRow> {
  const r = await db.get<RecallRow>('SELECT * FROM recalls WHERE id = ?', id)
  if (!r) throw new Error('That explanation no longer exists.')
  return r
}
function range(text: string, start: unknown, end: unknown): [number, number] {
  const a = Math.floor(Number(start))
  const b = Math.floor(Number(end))
  if (!(a >= 0 && b > a && b <= text.length) || !text.slice(a, b).trim()) throw new Error('Select some text first.')
  if (b - a > MAX_PASSAGE) throw new Error('That is a lot to remember at once. Select the one paragraph that carries the idea.')
  return [a, b]
}

/** What the reader said they want from this book, in their words. Never more than that. */
async function about(db: DB, bookId: number): Promise<{ text: string; purpose: string }> {
  const o = await db.get<{ purpose: string; anchor: string; audience: string; baseline: string }>('SELECT purpose, anchor, audience, baseline FROM orientations WHERE book_id = ? ORDER BY id DESC LIMIT 1', bookId)
  if (!o) return { text: '(nothing said)', purpose: '' }
  const lines =
    o.purpose === 'change'
      ? [`Wants to change: ${o.anchor}`, `A moment they described: ${o.baseline}`, `What they hope for: ${o.audience}`]
      : o.purpose === 'apply'
        ? [`Has to make or decide: ${o.anchor}`, `For whom: ${o.audience}`]
        : [`Reads only to know and explain the subject: ${o.anchor}`]
  return { text: lines.filter((l) => !/: $/.test(l)).join('\n').slice(0, 3000), purpose: o.purpose }
}
const head = (s: Sec) => `Book: ${s.book}${s.author ? ` by ${s.author}` : ''}\nChapter: ${s.title}`

export const chapterCards = async (db: DB, bookId: number, ord: number) =>
  (await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM note_sources WHERE book_id = ? AND section_ord = ?', bookId, ord))!.n

/** Cards that can be used as they are. A quotation that is not word for word in the passage is dropped. */
function usable(c: { idea: { front: string; back: string }; situation: { front: string; back: string }; exact: string }, at: { start: number; end: number; passage: string }): Proposal[] {
  const out: Proposal[] = []
  if (c.idea.front.trim() && c.idea.back.trim()) out.push({ kind: 'idea', front: c.idea.front.trim(), back: c.idea.back.trim(), ...at })
  if (c.situation.front.trim() && c.situation.back.trim()) out.push({ kind: 'situation', front: c.situation.front.trim(), back: c.situation.back.trim(), ...at })
  const exact = c.exact.trim()
  const plain = normalize(exact.replace(/\{\{c\d+::([\s\S]*?)(?:::[\s\S]*?)?\}\}/g, '$1')).text.trim()
  if (exact && clozeNumbers(exact).length && plain && normalize(at.passage).text.includes(plain)) out.push({ kind: 'exact', front: exact, back: '', ...at })
  return out
}

const images = (db: DB, bookId: number, ord: number, start: number, end: number) =>
  db.all<{ id: number; title: string }>(
    "SELECT id, title FROM marks WHERE book_id = ? AND section_ord = ? AND kind = 'visual' AND status = 'ready' AND file <> '' AND start < ? AND \"end\" > ? ORDER BY id DESC",
    bookId,
    ord,
    end,
    start,
  )

export async function check({ db, tutor }: Ctx, input: CheckInput, now = Date.now()) {
  const sec = await section(db, input.bookId, input.ord)
  const text = String(input.text ?? '').trim().slice(0, 8000)
  if (text.length < 15) throw new Error('Explain it in a sentence or two first.')
  const old = input.id ? await getRecall(db, input.id) : null
  const you = await about(db, input.bookId)
  const learner = `<learner>\n${text}\n</learner>`
  let points: Point[]
  let verdictNow: Verdict
  let proposals: Proposal[] = []
  let at: [number, number] = [0, 0]
  if (input.kind === 'chapter') {
    const r = await tutor.ask({ system: CHAPTER_SYSTEM, schema: ChapterCheck, prompt: `${head(sec)}\n\n<passage>\n${sec.text.slice(0, 200_000)}\n</passage>\n\nTheir explanation:\n${learner}`, timeoutMs: LONG_CALL })
    points = r.points.slice(0, 6).map(({ point, met, hint, start, end }) => {
      const span = locate(sec.text, start, end)
      return { point, met, hint: met ? '' : hint, ...(span && span[1] - span[0] <= 2500 ? { start: span[0], end: span[1], passage: sec.text.slice(...span) } : {}) }
    })
    verdictNow = r.verdict
  } else {
    at = range(sec.text, input.start, input.end)
    const passage = sec.text.slice(...at)
    const r = await tutor.ask({
      system: PASSAGE_SYSTEM,
      schema: PassageCheck,
      prompt: `${head(sec)}\n\nWhat the reader told you they want from this book:\n<learner>\n${you.text}\n</learner>\n\n<passage>\n${passage}\n</passage>\n\nTheir explanation, from memory:\n${learner}`,
    })
    points = r.points.slice(0, 4).map((p) => ({ ...p, hint: p.met ? '' : p.hint }))
    verdictNow = r.verdict
    const where = { start: at[0], end: at[1], passage }
    proposals = usable(r, where)
    const back = r.image.back.trim() || r.idea.back.trim()
    for (const m of await images(db, input.bookId, input.ord, at[0], at[1])) proposals.push({ kind: 'image', front: 'What idea does this picture stand for, and why does it hold?', back, markId: m.id, ...where })
    // For a book that should change what they do, the moment it decides comes first.
    if (you.purpose === 'change' || you.purpose === 'apply') proposals.sort((a, b) => Number(b.kind === 'situation') - Number(a.kind === 'situation'))
  }
  if (!points.length) throw new Error('The tutor could not check that. Try again.')
  // The model's verdict never outranks its own points.
  if (points.every((p) => p.met)) verdictNow = 'solid'
  else if (verdictNow === 'solid') verdictNow = 'partly'
  let id = old?.id
  if (old) await db.run('UPDATE recalls SET explanation = ?, verdict = ?, points = ?, tries = tries + 1 WHERE id = ?', text, verdictNow, JSON.stringify(points), old.id)
  else
    id = await db.insert(
      'INSERT INTO recalls(book_id, section_ord, kind, start, "end", explanation, verdict, points, created_at) VALUES(?,?,?,?,?,?,?,?,?)',
      input.bookId,
      input.ord,
      input.kind === 'chapter' ? 'chapter' : 'passage',
      at[0],
      at[1],
      text,
      verdictNow,
      JSON.stringify(points),
      now,
    )
  return {
    id: id!,
    verdict: verdictNow,
    // What was missed is never spelled out, only pointed at. The reader goes back for it.
    points: points.map((p) => ({ ...p, point: p.met ? p.point : '' })),
    proposals,
    cards: await chapterCards(db, input.bookId, input.ord),
    cap: CHAPTER_CARDS,
  }
}

export async function propose({ db, tutor }: Ctx, id: number, picks: { start: number; end: number }[]) {
  const r = await getRecall(db, id)
  const sec = await section(db, r.book_id, r.section_ord)
  const spans = picks.slice(0, 8).map((p) => range(sec.text, p.start, p.end))
  if (!spans.length) throw new Error('Choose at least one passage.')
  const res = await tutor.ask({
    system: PROPOSE_SYSTEM,
    schema: Proposed,
    prompt: `${head(sec)}\n\nWhat the reader told you they want from this book:\n<learner>\n${(await about(db, r.book_id)).text}\n</learner>\n\nTheir explanation of the chapter:\n<learner>\n${r.explanation}\n</learner>\n\n${spans.map((s, i) => `Passage ${i}:\n<passage>\n${sec.text.slice(...s)}\n</passage>`).join('\n\n')}`,
    timeoutMs: LONG_CALL,
  })
  const groups = await Promise.all(
    spans.map(async ([start, end], i) => {
      const at = { start, end, passage: sec.text.slice(start, end) }
      const item = res.items.find((x) => x.index === i)
      const options = item ? usable(item, at) : []
      if (item) {
        for (const m of await images(db, r.book_id, r.section_ord, start, end)) {
          options.push({ kind: 'image', front: 'What idea does this picture stand for, and why does it hold?', back: item.idea.back.trim(), markId: m.id, ...at })
        }
      }
      return { ...at, options }
    }),
  )
  return { groups }
}

const TYPE = { idea: 'basic', situation: 'case', exact: 'cloze', image: 'image' } as const

export async function addCards({ db, store }: Ctx, id: number, cards: CardInput[], now = Date.now()) {
  const r = await getRecall(db, id)
  const sec = await section(db, r.book_id, r.section_ord)
  if (!cards.length) throw new Error('Choose a card first.')
  const deckId = await bookDeck(db, r.book_id)
  // Everything is checked before anything is written, so a bad card never leaves half of them added.
  const ready: { type: (typeof TYPE)[CardKind]; fields: Record<string, string>; start: number; end: number }[] = []
  for (let i = 0; i < Math.min(cards.length, 10); i++) {
    const c = cards[i]
    if (!TYPE[c.kind]) throw new Error('Unknown card type.')
    const [start, end] = range(sec.text, c.start, c.end)
    const fields: Record<string, string> = c.kind === 'exact' ? { Text: c.front, Extra: c.back ?? '' } : { Front: c.front ?? '', Back: c.back ?? '' }
    if (c.kind === 'exact' ? !clozeNumbers(c.front ?? '').length : !c.front?.trim() || !c.back?.trim()) {
      throw new Error(c.kind === 'exact' ? 'Hide at least one word, like {{c1::this}}.' : 'Both sides of the card need something on them.')
    }
    if (c.kind === 'image') {
      const m = await db.get<MarkRow>("SELECT * FROM marks WHERE id = ? AND kind = 'visual' AND book_id = ?", Number(c.markId), r.book_id)
      if (!m?.file) throw new Error('That image is no longer there.')
      // The card keeps its own copy: removing the image from the page must not break a review.
      fields.Image = `mark-${m.id}-${now}-${i}${extname(m.file)}`
      const ok = await store.copyVisualToMedia(m.file, fields.Image)
      if (!ok) throw new Error('That image is no longer there.')
    }
    ready.push({ type: TYPE[c.kind], fields, start, end })
  }
  const explanation = r.kind === 'passage' ? r.explanation : ''
  for (const [i, c] of ready.entries()) {
    const { noteId } = await createNote(db, { type: c.type, deckId, fields: c.fields, source: `${sec.book}, ${sec.title}`, tags: 'reading' }, now + i)
    await db.run('INSERT INTO note_sources(note_id, book_id, section_ord, start, "end", passage, explanation) VALUES(?,?,?,?,?,?,?)', noteId, r.book_id, r.section_ord, c.start, c.end, sec.text.slice(c.start, c.end), explanation)
    // What became a card is marked on the page, unless the reader already marked it.
    const marked = await db.get("SELECT 1 FROM marks WHERE book_id = ? AND section_ord = ? AND kind <> 'ink' AND start < ? AND \"end\" > ?", r.book_id, r.section_ord, c.end, c.start)
    if (!marked) await db.run("INSERT INTO marks(book_id, section_ord, kind, start, \"end\", quote, color, created_at) VALUES(?,?,'highlight',?,?,?,'yellow',?)", r.book_id, r.section_ord, c.start, c.end, sec.text.slice(c.start, c.end), now)
  }
  await db.run('UPDATE recalls SET done_at = ? WHERE id = ?', now, id)
  const deck = (await db.get<{ name: string }>('SELECT name FROM decks WHERE id = ?', deckId))!
  return { added: ready.length, cards: await chapterCards(db, r.book_id, r.section_ord), cap: CHAPTER_CARDS, deck: { id: deckId, name: deck.name } }
}

/** A chapter explained without adding any card still counts as explained. */
export async function skipCards(db: DB, id: number, now = Date.now()): Promise<void> {
  const r = await getRecall(db, id)
  await db.run('UPDATE recalls SET done_at = ? WHERE id = ?', now, r.id)
}

/** What the end of a chapter needs: the passages the reader kept, and how the last attempt went. */
export async function finishInfo(db: DB, bookId: number, ord: number) {
  const [sec, kept, last, endRow, you, cCards] = await Promise.all([
    section(db, bookId, ord),
    db.all<{ id: number; kind: string; start: number; end: number; quote: string; color: string; body: string; title: string }>(
      "SELECT id, kind, start, \"end\", quote, color, body, title FROM marks WHERE book_id = ? AND section_ord = ? AND kind <> 'ink' AND status = 'ready' ORDER BY start, id",
      bookId,
      ord,
    ),
    db.get<{ explanation: string; verdict: Verdict; done_at: number | null }>("SELECT explanation, verdict, done_at FROM recalls WHERE book_id = ? AND section_ord = ? AND kind = 'chapter' ORDER BY id DESC LIMIT 1", bookId, ord),
    db.get<{ n: number }>('SELECT MAX(ord) AS n FROM sections WHERE book_id = ?', bookId),
    about(db, bookId),
    chapterCards(db, bookId, ord),
  ])
  // One passage can carry a highlight, an answer and an image. It is offered once.
  const seen = new Map<string, (typeof kept)[number] & { image: number | null; cards: number }>()
  for (const m of kept) {
    const key = `${m.start}:${m.end}`
    const was = seen.get(key)
    if (was) was.image ??= m.kind === 'visual' ? m.id : null
    else {
      const n = (await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM note_sources WHERE book_id = ? AND section_ord = ? AND start < ? AND "end" > ?', bookId, ord, m.end, m.start))!.n
      seen.set(key, { ...m, image: m.kind === 'visual' ? m.id : null, cards: n })
    }
  }
  const end = endRow!.n
  return {
    book: { id: bookId, title: sec.book },
    title: sec.title,
    purpose: you.purpose,
    kept: [...seen.values()].filter((k) => k.end - k.start <= MAX_PASSAGE),
    cards: cCards,
    cap: CHAPTER_CARDS,
    last: last ? { verdict: last.verdict, at: last.done_at } : null,
    next: ord < end ? ord + 1 : null,
  }
}

/** For the contents page: which chapters were explained, and how many cards each gave. */
export async function recallStates(db: DB, bookId: number) {
  const [cards, done] = await Promise.all([
    db.all<{ ord: number; n: number }>('SELECT section_ord AS ord, COUNT(*) AS n FROM note_sources WHERE book_id = ? GROUP BY section_ord', bookId),
    db.all<{ ord: number }>("SELECT DISTINCT section_ord AS ord FROM recalls WHERE book_id = ? AND kind = 'chapter' AND done_at IS NOT NULL", bookId),
  ])
  return [...new Set([...cards, ...done].map((x) => x.ord))].map((ord) => ({ ord, explained: done.some((d) => d.ord === ord), cards: cards.find((c) => c.ord === ord)?.n ?? 0 }))
}
