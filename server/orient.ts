import { z } from 'zod'
import type { DB } from './db.ts'
import { tx } from './db.ts'
import { DATA_RULE, Gap, GAP_SYSTEM, locate } from './learn.ts'
import type { Tutor } from './tutor.ts'

/** Why the book is being read: to use at work, or to know and be able to explain. */
export type Purpose = 'apply' | 'change' | 'know'
type Step = 'cases' | 'map' | 'surprise' | 'done'

const BOOK_CAP = 600_000
const LONG_CALL = 600_000

type Orientation = {
  id: number
  deck_id: number
  book_id: number
  purpose: Purpose
  anchor: string
  audience: string
  due: string
  baseline: string
  kind: string
  thesis: string
  thesis_ord: number
  suggest_ord: number
  suggest_reason: string
  start_ord: number
  surprise_row: number | null
  commitment: string
  step: Step
}
type Row = {
  id: number
  orientation_id: number
  ord: number
  label: string
  prompt: string
  section_ord: number
  passage: string
  rubric: string
  guess: string | null
  sure: number
  state: string
  idea_id: number | null
  applied: string
  applied_at: number | null
}

const Prepared = z.object({
  kind: z.string(),
  thesis_section: z.number(),
  thesis_start: z.string(),
  thesis_end: z.string(),
  rows: z.array(z.object({ label: z.string(), prompt: z.string(), section: z.number(), passage_start: z.string(), passage_end: z.string(), rubric: z.array(z.string()) })),
})
const Graded = z.object({
  rows: z.array(z.object({ index: z.number(), state: z.enum(['owns', 'partial', 'absent', 'misconception']) })),
  start_section: z.number(),
  reason: z.string(),
  surprise_index: z.number(),
})
const Found = z.object({ section: z.number(), passage_start: z.string(), passage_end: z.string(), rubric: z.array(z.string()) })

const SHARED = `The book is given as numbered sections. Work out what kind of book it is (for example how-to, business, biography, history, science, philosophy, memoir, narrative) and put that word in "kind".

thesis_start and thesis_end: the first and last six to ten words of ONE sentence, or two adjacent ones, in which the author states the book's main claim or aim in their own words, copied character for character, with thesis_section set to that section's number. If the author never states it, leave both empty and set thesis_section to -1. Never write a thesis yourself.

For every row also return:
- section: the number of the section where the book best addresses it, or -1 if the book does not.
- passage_start and passage_end: the first and last six to ten words of one continuous passage of about 60 to 180 words in that section where the author addresses it in their own words, copied character for character. Leave empty when section is -1.
- rubric: two or three short criteria a correct explanation of the author's answer would meet, based only on that passage. They are fixed now and used later to grade the learner.

The learner sees only the label and the prompt, never the rubric, and has not read the book. ${DATA_RULE}`

export const FACTS = `Use only what the learner told you about themselves. Never invent facts about them: no made-up goals, numbers, people, habits or events. Where they told you too little to set a case, ask the question plainly about their own experience ("Think of the last time ... What did you do?") and do not build a scenario.`

const APPLY_SYSTEM = `You prepare the first ten minutes with a book for a learner who will use it on a real piece of work. You are given their piece of work and the whole book.

Write exactly five rows. Each is a decision their piece of work requires on which this book takes a clear position.
- label: the decision as a short question about THEIR work, three to eight words, in plain words they would use themselves. It names the decision and gives away nothing about the author's view.
- prompt: a short concrete case set in their own piece of work (their audience, their product) that forces that decision. Two or three sentences. Someone who has not read the book must be able to answer in a sentence or two. It must not reveal or hint at the author's answer, and must not use the book's special terms.
Choose decisions that matter most to their piece of work, spread across the book and not all from one chapter. Fit the cases to the kind of book: for a how-to book, what to do; for a biography or history read for work, what the subject's way of working implies for a choice they face.

${FACTS}

Write labels and prompts in the language the learner wrote in.

${SHARED}`

const CHANGE_SYSTEM = `You prepare the first ten minutes with a book for a learner who reads it to change something in how they think or act. You are given what they want to change, a recent moment they described, what they hope will be different, and the whole book.

Write exactly five rows. Each is a choice they face in the situation they described on which this book takes a clear position, and where what most people do differs from what the author advises.
- label: the choice as a short question in the first person, three to eight words, in plain words they would use themselves. It gives away nothing about the author's view.
- prompt: one or two sentences that put the choice to them inside the moment or the aim they described, quoting or closely following their own words. End with one direct question about what they do or would do. Someone who has not read the book must be able to answer in a sentence from their own experience. It must not reveal or hint at the author's answer, and must not use the book's special terms.
Choose the choices that bear most on what they said they want to change, spread across the book and not all from one chapter. Order them from the most concrete to the most abstract.

${FACTS}

Write labels and prompts in the language the learner wrote in.

${SHARED}`

const KNOW_SYSTEM = `You prepare the first ten minutes with a book for a learner who reads it to know the subject and be able to explain it. You are given the questions they wrote and the whole book.

Return one row per question, in the same order. Keep each question exactly as they wrote it, as both label and prompt. Do not add, merge, improve or translate questions. For each, find where the book best answers it.

${SHARED}`

const GRADE_SYSTEM = `A learner answered a few questions from memory before reading a book. Compare each answer with what the author says in the matching passage and rubric. This is used only to decide where they start reading. They are not shown your judgment.

For each row give a state: "owns" when the answer already matches the author; "partial" when part is there; "absent" when they did not know or left it blank; "misconception" when the answer contradicts the author. Judge meaning, not wording or language. A row with no passage is "absent".

start_section: the section they should read first. Prefer the section behind a row they marked sure and got wrong; next a misconception; next the gap the rest of the book depends on.
reason: at most 30 words, addressed to the learner as "you", in their language, saying why to start there. Refer to their own answer or their piece of work. Do not state or hint at what the author says.
surprise_index: the index of the one row whose passage most clearly contradicts or goes beyond what they answered, preferring rows marked sure. It must be a row that has a passage. Use -1 if no row has one.

${DATA_RULE}`

const FIND_SYSTEM = `A learner reading a book added a question of their own. Find where the book best answers it.

Return section (the section's number, or -1 if the book does not address it), passage_start and passage_end (the first and last six to ten words of one continuous passage of about 60 to 180 words in that section where the author addresses it, copied character for character; empty when section is -1), and rubric (two or three short criteria a correct explanation of the author's answer would meet, based only on that passage). ${DATA_RULE}`

type Sec = { ord: number; title: string; text: string }

async function sections(db: DB, bookId: number): Promise<Sec[]> {
  return db.all<Sec>('SELECT ord, title, text FROM sections WHERE book_id = ? ORDER BY ord', bookId)
}

/** The book as numbered sections. A very long book is sampled, and the tutor is told so. */
export function bookText(secs: Sec[], cap = BOOK_CAP): string {
  const total = secs.reduce((a, s) => a + s.text.length, 0)
  const ratio = total > cap ? cap / total : 1
  const body = secs
    .map((s) => {
      let text = s.text
      if (ratio < 1) {
        const keep = Math.max(1500, Math.floor(s.text.length * ratio))
        if (keep < s.text.length) text = `${s.text.slice(0, Math.floor(keep * 0.6))}\n[\u2026 part of this section is left out \u2026]\n${s.text.slice(s.text.length - Math.floor(keep * 0.4))}`
      }
      return `<section n="${s.ord}" title="${s.title.replace(/"/g, "'")}">\n${text}\n</section>`
    })
    .join('\n\n')
  return ratio < 1 ? `Note: this book is long, so each section is shown in part. Only quote text that is shown.\n\n${body}` : body
}

function span(secs: Sec[], ord: number, start: string, end: string, max = 3000): string {
  const sec = secs.find((s) => s.ord === ord)
  if (!sec || !start.trim() || !end.trim()) return ''
  const at = locate(sec.text, start, end)
  if (!at) return ''
  const text = sec.text.slice(at[0], at[1]).trim()
  return text.length >= 40 && text.length <= max ? text : ''
}

async function getOrientation(db: DB, id: number): Promise<Orientation> {
  const o = await db.get<Orientation>('SELECT * FROM orientations WHERE id = ?', id)
  if (!o) throw new Error('That book has not been started in this deck.')
  return o
}
const rowsOf = (db: DB, id: number) => db.all<Row>('SELECT * FROM orient_rows WHERE orientation_id = ? ORDER BY ord', id)

export async function findOrientation(db: DB, deckId: number, bookId: number): Promise<number | null> {
  const o = await db.get<{ id: number }>('SELECT id FROM orientations WHERE deck_id = ? AND book_id = ?', deckId, bookId)
  return o?.id ?? null
}

type IdeaBit = { id: number; status: string; guess: string | null; explanation: string | null; feedback: string | null }

/** Everything the screens need. The author's passages stay out of it until the learner has earned them. */
export async function orientationView(db: DB, id: number) {
  const o = await getOrientation(db, id)
  const [rows, book, deck, toc] = await Promise.all([
    rowsOf(db, id),
    db.get<{ id: number; title: string; author: string }>('SELECT id, title, author FROM books WHERE id = ?', o.book_id),
    db.get<{ id: number; name: string }>('SELECT id, name FROM decks WHERE id = ?', o.deck_id),
    db.all<{ ord: number; title: string }>('SELECT ord, title FROM sections WHERE book_id = ? ORDER BY ord', o.book_id),
  ])
  const answered = o.step !== 'cases'
  const surprise = rows.find((r) => r.id === o.surprise_row)
  const mappedRows = await Promise.all(
    rows.map(async (r) => {
      const idea = r.idea_id ? await db.get<IdeaBit>('SELECT id, status, guess, explanation, feedback FROM ideas WHERE id = ?', r.idea_id) : undefined
      const verdict = idea?.feedback ? (JSON.parse(idea.feedback) as { verdict: string }).verdict : null
      const verified = verdict === 'solid'
      const seen = !!idea || r.id === o.surprise_row
      return {
        id: r.id,
        label: r.label,
        prompt: r.prompt,
        guess: r.guess ?? idea?.guess ?? null,
        sure: !!r.sure,
        sectionOrd: answered ? r.section_ord : -1,
        section: answered ? (toc.find((t) => t.ord === r.section_ord)?.title ?? '') : '',
        inBook: r.section_ord >= 0,
        passage: seen && o.step !== 'cases' && o.step !== 'map' ? r.passage : '',
        ideaId: idea?.id ?? null,
        ideaOpen: idea?.status === 'open',
        explanation: idea?.explanation ?? '',
        verdict,
        applied: r.applied,
        appliedAt: r.applied_at,
        color: (verified ? 'green' : (r.guess ?? idea?.guess ?? null) !== null ? 'amber' : 'white') as 'green' | 'amber' | 'white',
        sureWrong: !verified && !!r.sure && (r.state === 'misconception' || r.state === 'absent'),
      }
    }),
  )
  return {
    id: o.id,
    deck: deck!,
    book: book!,
    purpose: o.purpose,
    anchor: o.anchor,
    audience: o.audience,
    due: o.due,
    baseline: o.baseline,
    kind: o.kind,
    step: o.step,
    commitment: o.commitment,
    // The book itself appears only after the cold answers are in.
    toc: answered ? toc : [],
    thesis: answered && o.thesis ? { text: o.thesis, section: toc.find((t) => t.ord === o.thesis_ord)?.title ?? '' } : null,
    suggest: answered && o.suggest_ord >= 0 ? { ord: o.suggest_ord, reason: o.suggest_reason } : null,
    startOrd: o.start_ord,
    surprise:
      (o.step === 'surprise' || o.step === 'done') && surprise
        ? { rowId: surprise.id, label: surprise.label, guess: surprise.guess ?? '', passage: surprise.passage, section: toc.find((t) => t.ord === surprise.section_ord)?.title ?? '' }
        : null,
    rows: mappedRows,
  }
}
export type OrientationView = Awaited<ReturnType<typeof orientationView>>

export type StartInput = { deckId: number; bookId: number; purpose: Purpose; anchor: string; audience?: string; due?: string; baseline?: string; questions?: string[]; replace?: boolean }

/** Step 1: the learner names what the book is for. The tutor then prepares the rows from the whole book. */
export async function startOrientation(db: DB, tutor: Tutor, input: StartInput, now = Date.now()): Promise<OrientationView> {
  const anchor = input.anchor.trim()
  const questions = (input.questions ?? []).map((q) => q.trim()).filter(Boolean).slice(0, 7)
  if (input.purpose !== 'apply' && input.purpose !== 'know' && input.purpose !== 'change') throw new Error('Choose what you are reading this book for.')
  if (input.purpose === 'apply' && anchor.length < 8) throw new Error('Say what you have to make, in a few words.')
  if (input.purpose === 'change' && anchor.length < 8) throw new Error('Say what you want to change, in a few words.')
  if (input.purpose === 'change' && (input.baseline?.trim().length ?? 0) < 40) throw new Error('Describe one recent moment in a few sentences. The questions are built from it.')
  if (input.purpose === 'know' && questions.length < 2) throw new Error('Write at least two questions you want answered.')
  const linked = await db.get('SELECT 1 FROM deck_books WHERE deck_id = ? AND book_id = ?', input.deckId, input.bookId)
  if (!linked) throw new Error('That book is not linked to this deck.')
  const old = await findOrientation(db, input.deckId, input.bookId)
  if (old && !input.replace) throw new Error('This book is already started in this deck.')
  const secs = await sections(db, input.bookId)
  const book = (await db.get<{ title: string; author: string }>('SELECT title, author FROM books WHERE id = ?', input.bookId))!
  const head = `Book: ${book.title}${book.author ? ` by ${book.author}` : ''}`
  const brief =
    input.purpose === 'apply'
      ? `<learner>\nPiece of work: ${anchor}\nFor whom: ${input.audience?.trim() || '(not said)'}\nDue: ${input.due?.trim() || '(not said)'}\nCurrent version:\n${input.baseline?.trim().slice(0, 6000) || '(none pasted)'}\n</learner>`
      : input.purpose === 'change'
        ? `<learner>\nWants to change: ${anchor}\nA recent moment, in their words:\n${input.baseline?.trim().slice(0, 6000)}\nWhat would be different if the book worked: ${input.audience?.trim() || '(not said)'}\n</learner>`
        : `<learner>\nWants to be able to explain: ${anchor || book.title}\nQuestions:\n${questions.map((q, i) => `${i + 1}. ${q}`).join('\n')}\n</learner>`
  const prep = await tutor.ask({ system: input.purpose === 'apply' ? APPLY_SYSTEM : input.purpose === 'change' ? CHANGE_SYSTEM : KNOW_SYSTEM, schema: Prepared, prompt: `${head}\n\n${brief}\n\n${bookText(secs)}`, timeoutMs: LONG_CALL })
  const made =
    input.purpose === 'know'
      ? questions.map((q, i) => ({ ...(prep.rows[i] ?? { section: -1, passage_start: '', passage_end: '', rubric: [] }), label: q, prompt: q }))
      : prep.rows.filter((r) => r.label.trim() && r.prompt.trim()).slice(0, 5)
  if (!made.length) throw new Error('The tutor could not prepare this book. Try again.')
  const thesis = span(secs, prep.thesis_section, prep.thesis_start, prep.thesis_end, 700)
  return tx(db, async (db) => {
    // Changed goals replace the old ones only now that the new questions exist.
    if (old) await restart(db, old)
    const id = await db.insert(
      'INSERT INTO orientations(deck_id, book_id, purpose, anchor, audience, due, baseline, kind, thesis, thesis_ord, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      input.deckId,
      input.bookId,
      input.purpose,
      anchor || book.title,
      input.audience?.trim() ?? '',
      input.due?.trim() ?? '',
      input.baseline?.trim() ?? '',
      prep.kind.trim().toLowerCase().slice(0, 40),
      thesis,
      thesis ? prep.thesis_section : -1,
      now,
    )
    for (let i = 0; i < made.length; i++) {
      const r = made[i]
      const passage = span(secs, r.section, r.passage_start, r.passage_end)
      const ord = secs.some((s) => s.ord === r.section) ? r.section : -1
      await db.run(
        'INSERT INTO orient_rows(orientation_id, ord, label, prompt, section_ord, passage, rubric) VALUES(?,?,?,?,?,?,?)',
        id,
        i,
        r.label.trim().slice(0, 200),
        r.prompt.trim(),
        ord,
        passage,
        JSON.stringify(r.rubric.slice(0, 3)),
      )
    }
    const deck = (await db.get<{ goal: string }>('SELECT goal FROM decks WHERE id = ?', input.deckId))!
    if ((!deck.goal || old) && input.purpose !== 'know') await db.run('UPDATE decks SET goal = ? WHERE id = ?', anchor, input.deckId)
    return orientationView(db, id)
  })
}

/** Step 2: the cold answers. They are locked, graded out of sight, and used to choose where to start. */
export async function answerCases(db: DB, tutor: Tutor, id: number, answers: { rowId: number; guess: string; sure: boolean }[]): Promise<OrientationView> {
  const o = await getOrientation(db, id)
  if (o.step !== 'cases') return orientationView(db, id)
  const rows = await rowsOf(db, id)
  const given = rows.map((r) => answers.find((a) => a.rowId === r.id))
  if (!given.some((a) => a?.guess.trim())) throw new Error('Answer at least one. "I do not know" is a fair answer.')
  const graded = await tutor.ask({
    system: GRADE_SYSTEM,
    schema: Graded,
    prompt: `${o.purpose === 'apply' ? `Their piece of work: ${o.anchor}` : o.purpose === 'change' ? `They want to change: ${o.anchor}` : `They read to be able to explain: ${o.anchor}`}\n\n${rows
      .map(
        (r, i) =>
          `Row ${i} (section ${r.section_ord})\nQuestion: ${r.prompt}\nRubric: ${(JSON.parse(r.rubric) as string[]).join('; ') || '(none)'}\n<passage>\n${r.passage || '(no passage)'}\n</passage>\n<learner sure="${given[i]?.sure ? 'yes' : 'no'}">\n${given[i]?.guess.trim() || '(left blank)'}\n</learner>`,
      )
      .join('\n\n')}`,
  })
  const toc = await sections(db, o.book_id)
  await tx(db, async (db) => {
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      const a = given[i]
      const state = graded.rows.find((g) => g.index === i)?.state ?? 'absent'
      await db.run('UPDATE orient_rows SET guess = ?, sure = ?, state = ? WHERE id = ?', a?.guess.trim() || '', a?.sure && a.guess.trim() ? 1 : 0, r.passage ? state : 'absent', r.id)
    }
    const pick = rows[graded.surprise_index]?.passage ? rows[graded.surprise_index] : rows.find((r) => r.passage)
    const start = toc.some((s) => s.ord === graded.start_section) ? graded.start_section : (pick?.section_ord ?? toc[0]?.ord ?? 0)
    await db.run("UPDATE orientations SET step = 'map', suggest_ord = ?, suggest_reason = ?, surprise_row = ? WHERE id = ?", start, graded.reason.trim(), pick?.id ?? null, id)
  })
  return orientationView(db, id)
}

/** Step 3: the learner has seen the author's contents and chooses the first chapter. */
export async function chooseStart(db: DB, id: number, ord: number): Promise<OrientationView> {
  const o = await getOrientation(db, id)
  if (o.step === 'cases') throw new Error('Answer the questions first.')
  if (!(await db.get('SELECT 1 FROM sections WHERE book_id = ? AND ord = ?', o.book_id, ord))) throw new Error('That part of the book does not exist.')
  // The passage shown next comes from the chosen chapter when one of the rows lives there.
  const rank = (r: Row) => (r.sure && r.state !== 'owns' && r.state !== 'partial' ? 0 : r.state === 'misconception' ? 1 : r.state === 'absent' ? 2 : r.state === 'partial' ? 3 : 4)
  const local = (await rowsOf(db, id)).filter((r) => r.section_ord === ord && r.passage).sort((a, b) => rank(a) - rank(b))[0]
  if (o.step === 'map' && local) await db.run('UPDATE orientations SET surprise_row = ? WHERE id = ?', local.id, id)
  await db.run("UPDATE orientations SET start_ord = ?, step = CASE WHEN step = 'map' THEN 'surprise' ELSE step END WHERE id = ?", ord, id)
  // "Learn a new idea" on the deck continues from the chosen chapter.
  await db.run('UPDATE deck_books SET cursor_ord = ?, cursor_char = 0 WHERE deck_id = ? AND book_id = ?', ord, o.deck_id, o.book_id)
  return orientationView(db, id)
}

/** Step 4: one passage has been read and the learner says when the book will be used. */
export async function commit(db: DB, id: number, commitment: string, now = Date.now()): Promise<OrientationView> {
  const o = await getOrientation(db, id)
  if (o.step !== 'surprise' && o.step !== 'done') throw new Error('Pick a first chapter before finishing.')
  await db.run("UPDATE orientations SET commitment = ?, step = 'done', done_at = COALESCE(done_at, ?) WHERE id = ?", commitment.trim(), now, id)
  return orientationView(db, id)
}

export async function restart(db: DB, id: number): Promise<void> {
  const o = await getOrientation(db, id)
  await db.run('DELETE FROM orientations WHERE id = ?', o.id)
}

/** A row the learner adds later, in their own words. */
export async function addRow(db: DB, id: number, label: string): Promise<OrientationView> {
  const clean = label.trim()
  if (clean.length < 4) throw new Error('Write the question first.')
  const o = await getOrientation(db, id)
  const ord = (await db.get<{ n: number }>('SELECT COALESCE(MAX(ord), -1) + 1 AS n FROM orient_rows WHERE orientation_id = ?', id))!.n
  await db.run('INSERT INTO orient_rows(orientation_id, ord, label, prompt) VALUES(?,?,?,?)', o.id, ord, clean.slice(0, 200), clean)
  return orientationView(db, id)
}

export async function updateRow(db: DB, rowId: number, patch: { label?: string; applied?: string }, now = Date.now()): Promise<OrientationView> {
  const row = await db.get<Row>('SELECT * FROM orient_rows WHERE id = ?', rowId)
  if (!row) throw new Error('That row no longer exists.')
  if (patch.label !== undefined && patch.label.trim()) await db.run('UPDATE orient_rows SET label = ? WHERE id = ?', patch.label.trim().slice(0, 200), rowId)
  if (patch.applied !== undefined) await db.run('UPDATE orient_rows SET applied = ?, applied_at = ? WHERE id = ?', patch.applied.trim(), patch.applied.trim() ? now : null, rowId)
  return orientationView(db, row.orientation_id)
}

export async function deleteRow(db: DB, rowId: number): Promise<OrientationView> {
  const row = await db.get<{ orientation_id: number }>('SELECT orientation_id FROM orient_rows WHERE id = ?', rowId)
  if (!row) throw new Error('That row no longer exists.')
  await db.run('DELETE FROM orient_rows WHERE id = ?', rowId)
  return orientationView(db, row.orientation_id)
}

/** Open a row for study: guess (if not yet made), the author's passage, then the closed-book explanation. */
export async function openRow(db: DB, tutor: Tutor, rowId: number, now = Date.now()): Promise<{ ideaId: number; deckId: number }> {
  const row = await db.get<Row>('SELECT * FROM orient_rows WHERE id = ?', rowId)
  if (!row) throw new Error('That row no longer exists.')
  const o = await getOrientation(db, row.orientation_id)
  const prior = row.idea_id ? await db.get<{ id: number; status: string; guess: string | null; feedback: string | null }>('SELECT id, status, guess, feedback FROM ideas WHERE id = ?', row.idea_id) : undefined
  // An idea still in progress is resumed. One that was closed without a solid explanation gets a fresh attempt.
  if (prior && prior.status === 'open') return { ideaId: prior.id, deckId: o.deck_id }
  if (prior && prior.feedback && (JSON.parse(prior.feedback) as { verdict: string }).verdict === 'solid') throw new Error('You have already explained this one.')
  if (prior?.guess && !row.guess) row.guess = prior.guess
  const secs = await sections(db, o.book_id)
  const book = (await db.get<{ title: string }>('SELECT title FROM books WHERE id = ?', o.book_id))!
  let { passage, section_ord: ord, rubric } = row
  if (!passage) {
    const found = await tutor.ask({ system: FIND_SYSTEM, schema: Found, prompt: `Book: ${book.title}\n\n<learner>\n${row.prompt}\n</learner>\n\n${bookText(secs)}`, timeoutMs: LONG_CALL })
    passage = span(secs, found.section, found.passage_start, found.passage_end)
    if (!passage) throw new Error('The tutor could not find where this book answers that. Reword the question, or read the chapter and add your own cards.')
    ord = found.section
    rubric = JSON.stringify(found.rubric.slice(0, 3))
    await db.run('UPDATE orient_rows SET passage = ?, section_ord = ?, rubric = ? WHERE id = ?', passage, ord, rubric, rowId)
  }
  let gap: string | null = null
  if (row.guess) {
    try {
      gap = (await tutor.ask({ system: GAP_SYSTEM, schema: Gap, prompt: `Question: ${row.prompt}\n\n<learner>\n${row.guess}\n</learner>\n\n<passage>\n${passage}\n</passage>` })).gap.trim()
    } catch {
      // Reading goes ahead without the comparison.
    }
  }
  const title = secs.find((s) => s.ord === ord)?.title ?? ''
  const ideaId = await db.insert(
    'INSERT INTO ideas(deck_id, book_id, book_title, section_ord, section_title, title, question, passage, rubric, guess, gap, purpose, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    o.deck_id,
    o.book_id,
    book.title,
    ord,
    title,
    row.label.slice(0, 120),
    row.prompt,
    passage,
    rubric,
    row.guess || null,
    gap,
    o.purpose,
    now,
  )
  await db.run('UPDATE orient_rows SET idea_id = ? WHERE id = ?', ideaId, rowId)
  return { ideaId, deckId: o.deck_id }
}
