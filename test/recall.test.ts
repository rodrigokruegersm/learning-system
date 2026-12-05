import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { nameParts, parseBook, saveBook } from '../server/books.ts'
import { openDb, type DB } from '../server/db.ts'
import { deleteMark, getMark, saved, sectionMarks } from '../server/marks.ts'
import { addCards, check, finishInfo, propose, recallStates } from '../server/recall.ts'
import { createLocalFileStore } from '../server/storage.ts'
import { next } from '../server/study.ts'
import type { Tutor } from '../server/tutor.ts'

const P1 = 'Give a ship a harbour and every wind becomes useful, even the wind that blows the wrong way.'
const P2 = 'The rudder only works while the ship is moving, so it is better to sail badly than to wait for a perfect course.'
const BOOK = `# One\nA ship with no harbour sails in circles.\n\n${P1}\n\n${P2}\n\n${'Filler text that fills. '.repeat(20)}\n\n# Two\n${'More filler. '.repeat(40)}`
const good = {
  idea: { front: 'Why can a bad wind still help?', back: 'Because there is a harbour to steer for.' },
  situation: { front: 'You have an offer you did not plan for. How do you judge it?', back: 'By whether it moves you to your harbour.' },
  exact: 'Give a ship a harbour and {{c1::every wind}} becomes useful, even the wind that blows the wrong way.',
}
const passage = { points: [{ point: 'a target makes wind useful', met: true, hint: 'x' }, { point: 'SECRET even contrary wind', met: false, hint: 'What about the wind against you?' }], verdict: 'solid', ...good, image: { back: 'A target makes any wind useful.' } }

async function setup(script: Record<string, unknown>[]) {
  const db = openDb(':memory:')
  const book = await saveBook(db, await parseBook('b.md', new TextEncoder().encode(BOOK)))
  const text = (await db.get<{ text: string }>('SELECT text FROM sections WHERE book_id = ? AND ord = 0', book))!.text
  const prompts: string[] = []
  const tutor: Tutor = { mode: 'api', ask: async ({ prompt, schema }) => { prompts.push(prompt); const n = script.shift(); if (!n) throw new Error('tutor is away'); return schema.parse(n) } }
  const visuals = mkdtempSync(join(tmpdir(), 'ls-v-'))
  const mediaDir = join(mkdtempSync(join(tmpdir(), 'ls-m-')), 'media')
  const store = createLocalFileStore(mediaDir, visuals)
  const at = { start: text.indexOf(P1), end: text.indexOf(P1) + P1.length }
  return { ctx: { db, tutor, store }, db, book, text, prompts, visuals, mediaDir, at, two: { start: text.indexOf(P2), end: text.indexOf(P2) + P2.length } }
}
const image = async (db: DB, dir: string, book: number, at: { start: number; end: number }) => {
  writeFileSync(join(dir, 'p.jpg'), 'x')
  return db.insert("INSERT INTO marks(book_id, section_ord, kind, start, \"end\", by, what, file, created_at) VALUES(?,0,'visual',?,?,'ai','picture','p.jpg',1)", book, at.start, at.end)
}
const my = 'With a target, any wind can be used.'

describe('remembering a passage', () => {
  it('checks the explanation without giving away what was missed', async () => {
    const { ctx, book, at } = await setup([passage])
    await expect(check(ctx, { bookId: book, ord: 0, kind: 'passage', ...at, text: 'short' })).rejects.toThrow(/sentence or two/)
    const r = await check(ctx, { bookId: book, ord: 0, kind: 'passage', ...at, text: my })
    expect(r.verdict).toBe('partly') // the tutor said solid while one point was missing
    expect(r.points).toEqual([{ point: 'a target makes wind useful', met: true, hint: '' }, { point: '', met: false, hint: 'What about the wind against you?' }])
    expect(r.proposals.map((p) => p.kind)).toEqual(['idea', 'situation', 'exact'])
  })

  it('offers a quotation only when it is word for word, and the situation first when the book should change something', async () => {
    const { ctx, db, book, at, prompts } = await setup([{ ...passage, exact: 'Give a boat a port and {{c1::every wind}} helps.' }])
    await db.run("INSERT INTO decks(id, name, created_at) VALUES(1, 'd', 1)")
    await db.run("INSERT INTO orientations(deck_id, book_id, purpose, anchor, audience, baseline, kind, thesis, thesis_ord, created_at) VALUES(1, ?, 'change', 'Swing bigger', '', 'I priced it low', 'x', '', -1, 1)", book)
    const r = await check(ctx, { bookId: book, ord: 0, kind: 'passage', ...at, text: my })
    expect(r.proposals.map((p) => p.kind)).toEqual(['situation', 'idea'])
    expect(prompts[0]).toContain('I priced it low')
    expect(prompts[0]).not.toContain('What they hope for') // nothing was said there
  })

  it('adds the card with its passage, explanation and page, shown only behind the answer', async () => {
    const { ctx, db, book, at } = await setup([passage, passage])
    const r = await check(ctx, { bookId: book, ord: 0, kind: 'passage', ...at, text: 'First try at it, wrong.' })
    const again = await check(ctx, { bookId: book, ord: 0, kind: 'passage', ...at, text: my, id: r.id })
    expect(again.id).toBe(r.id)
    await expect(addCards(ctx, r.id, [{ ...r.proposals[0], back: ' ' }])).rejects.toThrow(/Both sides/)
    await expect(addCards(ctx, r.id, [r.proposals[0], { ...r.proposals[2], front: 'nothing hidden' }])).rejects.toThrow(/Hide at least one/)
    expect(await db.get('SELECT COUNT(*) AS n FROM notes')).toEqual({ n: 0 }) // all or nothing
    const done = await addCards(ctx, r.id, [r.proposals[1]])
    expect(done).toMatchObject({ added: 1, cards: 1 })
    const { card } = await next(db, done.deck.id)
    expect(card!.type).toBe('case')
    expect(card!.origin).toEqual({ bookId: book, ord: 0, start: at.start, passage: P1, explanation: my })
    expect(card!.front + card!.back).not.toContain(P1)
    const [m] = await sectionMarks(db, book, 0) // the passage is now marked on the page
    expect(m).toMatchObject({ kind: 'highlight', by: 'me', cards: 1, quote: P1 })
    expect((await saved(db)).items[0].mark.cards).toBe(1)
    await db.run('DELETE FROM books WHERE id = ?', book)
    expect((await next(db, done.deck.id)).card!.origin).toMatchObject({ bookId: null, passage: P1 }) // the card outlives the book
  })

  it('an image card keeps its own copy of the picture', async () => {
    const { ctx, db, book, at, visuals, mediaDir } = await setup([passage])
    const markId = await image(db, visuals, book, at)
    const r = await check(ctx, { bookId: book, ord: 0, kind: 'passage', ...at, text: my })
    const pic = r.proposals.find((p) => p.kind === 'image')!
    expect(pic).toMatchObject({ markId, back: 'A target makes any wind useful.' })
    const done = await addCards(ctx, r.id, [pic])
    await deleteMark({ db, store: ctx.store }, markId)
    await expect(getMark(db, markId)).rejects.toThrow()
    const { card } = await next(db, done.deck.id)
    const file = /\/media\/([\w.-]+)/.exec(card!.front)![1]
    expect(existsSync(join(mediaDir, file))).toBe(true)
    await expect(addCards(ctx, r.id, [pic])).rejects.toThrow(/no longer there/)
  })
})

describe('finishing a chapter', () => {
  it('names the later pieces of a cut chapter, but leaves numbered chapters alone', () => {
    expect(nameParts(['Intro', '7. Happiness', '112', '116', '8. Next', 'End', 'Index', 'About'])).toEqual(['Intro', '7. Happiness', '7. Happiness (part 2)', '7. Happiness (part 3)', '8. Next', 'End', 'Index', 'About'])
    expect(nameParts(['Title', '1', '2', '3'])).toEqual(['Title', '1', '2', '3'])
  })

  it('points back at missed passages, makes cards for the chosen ones, and marks the chapter explained', async () => {
    const { ctx, db, book, at, two } = await setup([
      { points: [{ point: 'a target', met: true, hint: '', start: 'Give a ship a harbour', end: 'that blows the wrong way.' }, { point: 'SECRET move first', met: false, hint: 'When does a rudder work?', start: 'The rudder only works while', end: 'wait for a perfect course.' }], verdict: 'partly' },
      { items: [{ index: 1, ...good, exact: '' }, { index: 0, idea: { front: 'Why move before you are sure?', back: 'You can only steer while moving.' }, situation: { front: '', back: '' }, exact: '' }] },
    ])
    const r = await check(ctx, { bookId: book, ord: 0, kind: 'chapter', text: my })
    expect(r.points[1]).toMatchObject({ point: '', hint: 'When does a rudder work?', ...two, passage: P2 })
    const { groups } = await propose(ctx, r.id, [two, at])
    expect(groups.map((g) => [g.passage, g.options.map((o) => o.kind)])).toEqual([[P2, ['idea']], [P1, ['idea', 'situation']]])
    await addCards(ctx, r.id, [groups[0].options[0], groups[1].options[1]])
    expect(await recallStates(db, book)).toEqual([{ ord: 0, explained: true, cards: 2 }])
    const info = await finishInfo(db, book, 0)
    expect(info).toMatchObject({ cards: 2, cap: 5, next: 1, last: { verdict: 'partly' } })
    expect(info.kept.map((k) => [k.quote, k.cards])).toEqual([[P1, 1], [P2, 1]])
    await expect(propose(ctx, r.id, [])).rejects.toThrow(/at least one/)
  })
})
