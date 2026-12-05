import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseBook, saveBook } from '../server/books.ts'
import { openDb } from '../server/db.ts'
import { addHighlight, addInk, askAi, deleteMark, failStale, getMark, retryJob, runJob, saved, sectionMarks, updateMark } from '../server/marks.ts'
import { createLocalFileStore } from '../server/storage.ts'
import { svgLayoutProblems, svgProblems } from '../server/svg.ts'
import type { Tutor } from '../server/tutor.ts'
import { paragraphs } from '../src/paragraphs.ts'

const TEXT = 'A ship with no harbour sails in circles.\n\nGive it a harbour and every wind becomes useful, even the wind that blows the wrong way.\n\nThe rudder only works while the ship moves.'
const ok = '<svg viewBox="0 0 900 400"><text x="100" y="100" font-size="20">Harbour</text></svg>'

async function setup(script: Record<string, unknown>[] = []) {
  const db = openDb(':memory:')
  const book = await saveBook(db, await parseBook('b.md', new TextEncoder().encode(`# One\n${TEXT}\n\n${'Filler text that fills. '.repeat(20)}`)))
  const text = (await db.get<{ text: string }>('SELECT text FROM sections WHERE book_id = ? AND ord = 0', book))!.text
  const prompts: string[] = []
  const tutor: Tutor = { mode: 'api', ask: async ({ prompt, schema }) => { prompts.push(prompt); const n = script.shift(); if (!n) throw new Error('tutor is away'); return schema.parse(n) } }
  const scenes: string[] = []
  const dir = mkdtempSync(join(tmpdir(), 'ls-marks-'))
  const store = createLocalFileStore(join(dir, 'media'), dir)
  const draw = async (scene: string, d: string, name: string) => { scenes.push(scene); writeFileSync(join(d, `${name}.png`), 'x'); return `${name}.png` }
  const start = text.indexOf('Give it')
  return { ctx: { db, tutor, draw, store }, db, book, text, prompts, scenes, dir, at: { bookId: book, ord: 0, start, end: start + 46 } }
}

describe('marks on the page', () => {
  it('finds each paragraph at its place in the text', () => {
    const t = ' One.\n\n\n\nTwo.\n\nThree. '
    for (const p of paragraphs(t)) expect(t.slice(p.start, p.start + p.text.length)).toBe(p.text)
    expect(paragraphs(t).map((p) => p.text)).toEqual(['One.', 'Two.', 'Three.'])
  })

  it('keeps the author\u2019s words for a highlight and lets a note be added, changed and removed', async () => {
    const { ctx, db, text, at } = await setup()
    const h = await addHighlight(db, { ...at, color: 'green' })
    expect(h.quote).toBe(text.slice(at.start, at.end))
    expect((await updateMark(db, h.id, { body: 'My words' })).body).toBe('My words')
    expect((await updateMark(db, h.id, { color: 'nonsense' })).color).toBe('yellow')
    await expect(addHighlight(db, { ...at, end: at.start })).rejects.toThrow(/Select some text/)
    await deleteMark(ctx, h.id)
    expect(await sectionMarks(db, at.bookId, 0)).toEqual([])
  })

  it('makes an image only when asked, sends the artist a scene and not the book, and can change it later', async () => {
    const { ctx, db, text, at, prompts, scenes, dir } = await setup([{ title: 'The harbour', alt: 'A captain.', scene: 'A captain steers by a pinned map.' }, { title: 'The harbour at night', alt: 'A captain.', scene: 'The same captain at night.' }])
    const { id } = await askAi(ctx, { ...at, what: 'picture', ask: 'a captain' })
    expect(await getMark(db, id)).toMatchObject({ status: 'working', quote: text.slice(at.start, at.end), by: 'ai' })
    expect((await saved(db)).items).toEqual([]) // nothing to show until it exists
    await runJob(ctx, id)
    expect(await getMark(db, id)).toMatchObject({ status: 'ready', title: 'The harbour', file: `${id}.png` })
    expect(scenes[0]).not.toContain('every wind')
    const second = await askAi(ctx, { ...at, what: 'picture', ask: 'at night', replyTo: id })
    await runJob(ctx, second.id)
    expect(prompts[1]).toContain('A captain steers by a pinned map.')
    await deleteMark(ctx, id)
    expect(existsSync(join(dir, `${id}.png`))).toBe(false)
    expect(existsSync(join(dir, `${second.id}.png`))).toBe(true)
  })

  it('answers about a passage, and a failed request can be tried again', async () => {
    const script: Record<string, unknown>[] = []
    const { ctx, db, at } = await setup(script)
    const { id } = await askAi(ctx, { ...at, what: 'answer', ask: 'why?' })
    await runJob(ctx, id)
    expect(await getMark(db, id)).toMatchObject({ status: 'failed', error: 'tutor is away' })
    script.push({ note: 'Because it has a target.' })
    await retryJob(db, id)
    await runJob(ctx, id)
    expect(await getMark(db, id)).toMatchObject({ status: 'ready', body: 'Because it has a target.' })
    const other = await askAi(ctx, { ...at, what: 'answer' })
    await failStale(db)
    expect((await getMark(db, other.id)).status).toBe('failed')
    await expect(askAi({ ...ctx, draw: null }, { ...at, what: 'picture' })).rejects.toThrow(/not enabled/)
  })

  it('sends a broken diagram back once', async () => {
    const { ctx, db, at, prompts, dir } = await setup([{ title: 't', alt: 'a', svg: ok.replace('<text', '<script/><text') }, { title: 't', alt: 'a', svg: ok }])
    const { id } = await askAi(ctx, { ...at, what: 'diagram' })
    await runJob(ctx, id)
    expect((await getMark(db, id)).status).toBe('ready')
    expect(prompts[1]).toContain('may not contain scripts')
    expect(existsSync(join(dir, `${id}.svg`))).toBe(true)
  })

  it('checks diagrams for code, broken XML and colliding labels', () => {
    expect(svgProblems(ok)).toEqual([])
    for (const bad of ['<image href="http://x"/>', '<a href="https://x">x</a>', '<g onclick="x()"/>', '<g>']) expect(svgProblems(ok.replace('<text', `${bad}<text`)).length).toBeGreaterThan(0)
    expect(svgLayoutProblems(ok)).toEqual([])
    expect(svgLayoutProblems(ok.replace('x="100"', 'x="860"'))[0]).toMatch(/runs off/)
    expect(svgLayoutProblems(ok.replace('</svg>', '<text x="110" y="104" font-size="20">Rudder</text></svg>'))[0]).toMatch(/overlap/)
  })

  it('gathers everything in the Saved tab in reading order, with strokes grouped by paragraph', async () => {
    const { db, at, book } = await setup()
    const stroke = { tool: 'pen', color: 'ink', size: 2, points: [[1, 2, 0.5], [3, 4, 0.5]] }
    await addHighlight(db, at)
    await addInk(db, { bookId: book, ord: 0, anchor: 'p:0', stroke })
    await addInk(db, { bookId: book, ord: 0, anchor: 'p:0', stroke })
    await expect(addInk(db, { bookId: book, ord: 0, anchor: 'x', stroke })).rejects.toThrow(/not on the page/)
    await expect(addInk(db, { bookId: book, ord: 0, anchor: 'p:0', stroke: { points: [['a']] } })).rejects.toThrow(/empty/)
    const { items, books } = await saved(db)
    expect(items.map((i) => i.type)).toEqual(['drawing', 'highlight'])
    expect(items[0].strokes).toHaveLength(2)
    expect(items[0].under).toContain('A ship with no harbour')
    expect(books).toHaveLength(1)
    await db.run('DELETE FROM books WHERE id = ?', book)
    expect((await saved(db)).items).toEqual([])
  })
})
