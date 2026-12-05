import { describe, expect, it } from 'vitest'
import { bookDeck, listBooks, parseBook, saveBook, setDeckBooks } from '../server/books.ts'
import { openDb } from '../server/db.ts'
import { createDeck } from '../server/decks.ts'
import { explain, finish } from '../server/learn.ts'
import { addRow, answerCases, bookText, chooseStart, commit, openRow, startOrientation, updateRow } from '../server/orient.ts'
import type { Tutor } from '../server/tutor.ts'

const P1 = 'Nobody walks into a shop wanting a drill. They want a hole in the wall, so the first rule of copy is to begin where the reader already is, with the thing he already wants.'
const P2 = 'A specific claim behaves differently. Baked at four this morning is a fact the reader can picture and check, and a claim that could be proven false is believed more readily.'
const pad = (n: number) => Array.from({ length: n }, (_, i) => `Filler sentence number ${i} says nothing of note about anything.`).join(' ')
const BOOK = `# One\nThis book argues that copy must serve what the reader already wants. ${pad(8)}\n\n${P1}\n\n${pad(8)}\n\n# Two\n${pad(8)}\n\n${P2}\n\n${pad(8)}`

function fakeTutor(script: Record<string, unknown>[]): Tutor & { prompts: string[] } {
  const prompts: string[] = []
  return { mode: 'api', prompts, ask: async ({ prompt, schema }) => { prompts.push(prompt); const n = script.shift(); if (!n) throw new Error('unexpected tutor call'); return schema.parse(n) } }
}

const prepared = {
  kind: 'How-To',
  thesis_section: 0,
  thesis_start: 'This book argues that copy must serve',
  thesis_end: 'what the reader already wants.',
  rows: [
    { label: 'What does the first line talk about?', prompt: 'Your page opens cold. What goes first?', section: 0, passage_start: 'Nobody walks into a shop wanting a drill.', passage_end: 'the thing he already wants.', rubric: ['Start from what the reader wants'] },
    { label: 'How do you word a claim?', prompt: 'You want to say the bread is fresh. How?', section: 1, passage_start: 'A specific claim behaves differently.', passage_end: 'is believed more readily.', rubric: ['Use a checkable fact'] },
    { label: 'A row the book does not cover', prompt: 'What price?', section: -1, passage_start: '', passage_end: '', rubric: [] },
  ],
}
const graded = { rows: [{ index: 0, state: 'misconception' }, { index: 1, state: 'owns' }, { index: 2, state: 'owns' }], start_section: 0, reason: 'You opened with the product.', surprise_index: 0 }

async function setup() {
  const db = openDb(':memory:')
  const deck = await createDeck(db, 'Copy')
  const book = await saveBook(db, await parseBook('plain.md', new TextEncoder().encode(BOOK)))
  await setDeckBooks(db, deck, [book])
  return { db, deck, book }
}

describe('starting a book', () => {
  it('keeps the book shut until the cold answers are locked, then leaves a grid', async () => {
    const { db, deck, book } = await setup()
    const tutor = fakeTutor([prepared, graded, { gap: 'You began with the product.' }, { criteria: [{ criterion: 'Start from what the reader wants', met: true, note: '' }], limits_note: '', verdict: 'solid', cards: [{ type: 'basic', front: 'Where does copy begin?', back: 'Where the reader already is.' }] }])
    await expect(startOrientation(db, tutor, { deckId: deck, bookId: book, purpose: 'apply', anchor: 'x' })).rejects.toThrow(/what you have to make/)
    let o = await startOrientation(db, tutor, { deckId: deck, bookId: book, purpose: 'apply', anchor: 'Rewrite the sales page', audience: 'cold owners' })
    expect(tutor.prompts[0]).toContain('<section n="1" title="Two">')
    expect(o.kind).toBe('how-to')
    expect(o.rows).toHaveLength(3)
    expect(o.toc).toEqual([]) // nothing of the book yet
    expect(o.thesis).toBeNull()
    expect(o.rows.every((r) => r.passage === '' && r.section === '')).toBe(true)
    expect((await db.get<{ goal: string }>('SELECT goal FROM decks WHERE id = ?', deck))!.goal).toBe('Rewrite the sales page')

    o = await answerCases(db, tutor, o.id, [{ rowId: o.rows[0].id, guess: 'Open with the product.', sure: true }, { rowId: o.rows[1].id, guess: 'Give the baking time.', sure: false }])
    expect(o.step).toBe('map')
    expect(o.thesis!.text).toBe('This book argues that copy must serve what the reader already wants.')
    expect(o.toc.map((t) => t.title)).toEqual(['One', 'Two'])
    expect(o.suggest).toEqual({ ord: 0, reason: 'You opened with the product.' })
    expect(o.rows[0].sureWrong).toBe(true)
    expect(o.rows[1].sureWrong).toBe(false)
    expect(o.rows[2].inBook).toBe(false)
    expect(o.surprise).toBeNull() // the passage waits for the chapter choice

    o = await chooseStart(db, o.id, 0)
    expect(o.surprise!.passage).toBe(P1)
    expect(o.rows[1].passage).toBe('') // other rows stay unread
    o = await commit(db, o.id, 'On Thursday I redraft the first screen.')
    expect(o.step).toBe('done')
    expect(o.rows.map((r) => r.color)).toEqual(['amber', 'amber', 'amber'])

    const opened = await openRow(db, tutor, o.rows[0].id)
    expect((await openRow(db, tutor, o.rows[0].id)).ideaId).toBe(opened.ideaId) // resumes
    const idea = await explain(db, tutor, opened.ideaId, 'Begin with what the reader already wants, not the product.', '')
    expect(idea.guess).toBe('Open with the product.')
    expect(idea.gap).toBe('You began with the product.')
    await finish(db, opened.ideaId, idea.feedback!.cards)
    o = await updateRow(db, o.rows[0].id, { applied: 'Rewrote the first screen.' })
    expect(o.rows[0].color).toBe('green')
    expect(o.rows[0].sureWrong).toBe(false)
    expect(o.rows[0].explanation).toContain('reader already wants')
    expect(o.rows[0].applied).toBe('Rewrote the first screen.')
    await expect(openRow(db, tutor, o.rows[0].id)).rejects.toThrow(/already explained/)
  })

  it('builds questions from a moment the reader described, and replaces goals only once new ones exist', async () => {
    const { db, deck, book } = await setup()
    const tutor = fakeTutor([prepared, prepared])
    const goal = { deckId: deck, bookId: book, purpose: 'change' as const, anchor: 'Stop pricing too low' }
    await expect(startOrientation(db, tutor, { ...goal, baseline: 'too short' })).rejects.toThrow(/recent moment/)
    const first = await startOrientation(db, tutor, { ...goal, baseline: 'A client asked for a price and I halved it before answering them.' })
    expect(tutor.prompts[0]).toContain('I halved it before answering')
    expect((await listBooks(db))[0].stage).toBe('starting')
    await expect(startOrientation(db, tutor, { ...goal, baseline: first.baseline })).rejects.toThrow(/already started/)
    const second = await startOrientation(db, tutor, { ...goal, anchor: 'Send proposals sooner', baseline: first.baseline, replace: true })
    expect(second.anchor).toBe('Send proposals sooner')
    await expect(startOrientation(db, tutor, { ...goal, baseline: first.baseline, replace: true })).rejects.toThrow(/unexpected tutor call/)
    expect(await db.get('SELECT COUNT(*) AS n FROM orientations')).toEqual({ n: 1 }) // a failed change keeps what was there
  })

  it('opens a book in its own deck, making one only when it has none', async () => {
    const { db, deck, book } = await setup()
    expect(await bookDeck(db, book)).toBe(deck)
    await setDeckBooks(db, deck, [])
    const made = await bookDeck(db, book)
    expect(made).not.toBe(deck)
    expect(await bookDeck(db, book)).toBe(made)
  })

  it('keeps a reader\u2019s own questions word for word, and finds the passage for a question added later', async () => {
    const { db, deck, book } = await setup()
    const tutor = fakeTutor([{ ...prepared, kind: 'biography', rows: [prepared.rows[1], prepared.rows[0]] }, { rows: [], start_section: 9, reason: '', surprise_index: -1 }, { section: 1, passage_start: 'A specific claim behaves differently.', passage_end: 'is believed more readily.', rubric: ['x'] }])
    await expect(startOrientation(db, tutor, { deckId: deck, bookId: book, purpose: 'know', anchor: '', questions: ['only one'] })).rejects.toThrow(/two questions/)
    let o = await startOrientation(db, tutor, { deckId: deck, bookId: book, purpose: 'know', anchor: '', questions: ['Why do facts persuade?', 'what do buyers want'] })
    expect(o.rows.map((r) => r.label)).toEqual(['Why do facts persuade?', 'what do buyers want'])
    expect(o.rows[0].prompt).toBe('Why do facts persuade?')
    o = await answerCases(db, tutor, o.id, [{ rowId: o.rows[0].id, guess: 'I do not know', sure: false }])
    expect(o.suggest!.ord).toBe(1) // falls back to the first row with a passage
    o = await commit(db, (await chooseStart(db, o.id, 1)).id, '')
    o = await addRow(db, o.id, 'What makes a claim believable?')
    expect(o.rows[2].color).toBe('white')
    const opened = await openRow(db, tutor, o.rows[2].id)
    const idea = (await db.get<{ guess: string | null; passage: string; purpose: string }>('SELECT guess, passage, purpose FROM ideas WHERE id = ?', opened.ideaId))!
    expect(idea).toEqual({ guess: null, passage: P2, purpose: 'know' }) // guess comes first in the study screen
  })

  it('samples a very long book instead of sending all of it', () => {
    const text = bookText([{ ord: 0, title: 'A', text: 'x'.repeat(50_000) }, { ord: 1, title: 'B', text: 'y'.repeat(50_000) }], 20_000)
    expect(text.length).toBeLessThan(25_000)
    expect(text).toContain('shown in part')
  })
})
