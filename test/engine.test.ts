import { describe, expect, it } from 'vitest'
import { openDb } from '../server/db.ts'
import { createDeck, deleteDeck, saveOptions } from '../server/decks.ts'
import { clozeNumbers, createNote, renderNote, updateNote } from '../server/notes.ts'
import { answerCard, bulk, counts, next, undo } from '../server/study.ts'
import { browse } from '../server/browse.ts'
import { stats } from '../server/stats.ts'
import { dayEnd, dayStart, intervalLabel } from '../server/time.ts'
import { parseSteps, resolveOptions } from '../server/options.ts'

// Noon, so the 04:00 day boundary is far away in either direction.
const T0 = new Date(2026, 10, 28, 12, 0, 0).getTime()
const MIN = 60_000
const DAY = 86_400_000

async function setup(cards = 3) {
  const db = openDb(':memory:')
  const deck = await createDeck(db, 'Copywriting', null, null, T0)
  for (let i = 0; i < cards; i++) await createNote(db, { type: 'basic', deckId: deck, fields: { Front: `Q${i}`, Back: `A${i}` } }, T0 + i)
  return { db, deck }
}

describe('time', () => {
  it('labels intervals the way Anki does', () => {
    expect(intervalLabel(MIN)).toBe('<1m')
    expect(intervalLabel(10 * MIN)).toBe('<10m')
    expect(intervalLabel(3 * 60 * MIN)).toBe('3h')
    expect(intervalLabel(4 * DAY)).toBe('4d')
    expect(intervalLabel(45 * DAY)).toBe('1.5mo')
    expect(intervalLabel(548 * DAY)).toBe('1.5y')
  })
  it('starts the study day at 04:00', () => {
    const threeAm = new Date(2026, 10, 28, 3, 0).getTime()
    expect(new Date(dayStart(threeAm)).getDate()).toBe(27)
    expect(dayEnd(T0) - dayStart(T0)).toBe(DAY)
  })
})

describe('notes', () => {
  it('makes one card per cloze number and hides only that one', () => {
    const cards = renderNote('cloze', { Text: 'Advertising is {{c1::salesmanship}}. Judge it by {{c2::sales::what?}}.' })
    expect(cards.map((c) => c.ord)).toEqual([0, 1])
    expect(cards[0].front).toContain('[...]')
    expect(cards[0].front).toContain('sales.')
    expect(cards[1].front).toContain('[what?]')
    expect(cards[1].back).toContain('<span class="cloze">sales</span>')
    expect(clozeNumbers('no cloze here')).toEqual([])
  })
  it('escapes what the user types', () => {
    expect(renderNote('basic', { Front: '<b>x</b>\nline', Back: 'y' })[0].front).toBe('&lt;b&gt;x&lt;/b&gt;<br>line')
  })
  it('rejects an empty card and a cloze without deletions', async () => {
    const { db, deck } = await setup(0)
    await expect(createNote(db, { type: 'basic', deckId: deck, fields: { Front: ' ', Back: 'a' } })).rejects.toThrow('front is empty')
    await expect(createNote(db, { type: 'cloze', deckId: deck, fields: { Text: 'plain' } })).rejects.toThrow('cloze')
  })
  it('adds and removes cloze cards when the text changes, keeping progress on the rest', async () => {
    const { db, deck } = await setup(0)
    const { noteId, cardIds } = await createNote(db, { type: 'cloze', deckId: deck, fields: { Text: '{{c1::a}} {{c2::b}}' } }, T0)
    await answerCard(db, cardIds[0], 4, T0)
    await updateNote(db, noteId, { fields: { Text: '{{c1::a}} {{c3::c}}' } }, T0)
    const rows = await db.all<{ ord: number; state: number }>('SELECT ord, state FROM cards WHERE note_id = ? ORDER BY ord', noteId)
    expect(rows.map((r) => r.ord)).toEqual([0, 2])
    expect(rows[0].state).toBe(2)
  })
})

describe('review queue', () => {
  it('counts new cards and respects the daily new limit', async () => {
    const { db, deck } = await setup(5)
    await saveOptions(db, deck, { newPerDay: 2 })
    expect(await counts(db, deck, T0)).toEqual({ new: 2, learn: 0, review: 0 })
  })

  it('walks a new card through Anki-style learning steps', async () => {
    const { db, deck } = await setup(1)
    const first = await next(db, deck, T0)
    expect(first.card?.kind).toBe('new')
    expect(first.card?.intervals[1]).toBe('<1m')
    expect(first.card?.intervals[3]).toBe('<10m')
    await answerCard(db, first.card!.id, 3, T0)
    expect(await counts(db, deck, T0)).toEqual({ new: 0, learn: 1, review: 0 })
    // Due in ten minutes: shown early because nothing else is left.
    const again = await next(db, deck, T0 + MIN)
    expect(again.card?.kind).toBe('learn')
    await answerCard(db, again.card!.id, 3, T0 + 10 * MIN)
    const row = (await db.get<{ state: number; due: number }>('SELECT state, due FROM cards'))!
    expect(row.state).toBe(2)
    expect(row.due).toBeGreaterThan(T0 + DAY)
    const done = await next(db, deck, T0 + 11 * MIN)
    expect(done.card).toBeNull()
  })

  it('shows learning cards first, then reviews, then new', async () => {
    const { db, deck } = await setup(3)
    const [a, b] = (await db.all<{ id: number }>('SELECT id FROM cards ORDER BY id')).map((r) => r.id)
    await answerCard(db, a, 4, T0) // straight to review
    await answerCard(db, b, 1, T0) // learning, due in a minute
    const later = T0 + 40 * DAY
    expect((await next(db, deck, later)).card?.id).toBe(b)
    await answerCard(db, b, 4, later)
    expect((await next(db, deck, later)).card?.id).toBe(a)
    expect(await counts(db, deck, later)).toEqual({ new: 1, learn: 0, review: 2 - 1 })
  })

  it('stops showing reviews once the daily review limit is reached', async () => {
    const { db, deck } = await setup(3)
    for (const r of await db.all<{ id: number }>('SELECT id FROM cards')) await answerCard(db, r.id, 4, T0)
    await saveOptions(db, deck, { maxReviewsPerDay: 1 })
    const later = T0 + 60 * DAY
    expect((await counts(db, deck, later)).review).toBe(1)
    const one = await next(db, deck, later)
    await answerCard(db, one.card!.id, 3, later)
    expect((await counts(db, deck, later)).review).toBe(0)
    expect((await next(db, deck, later)).card).toBeNull()
  })

  it('undo restores the card exactly and removes the log entry', async () => {
    const { db, deck } = await setup(1)
    const before = await db.get('SELECT * FROM cards')
    const card = (await next(db, deck, T0)).card!
    await answerCard(db, card.id, 1, T0)
    expect(await undo(db)).toEqual({ cardId: card.id, deckId: deck })
    expect(await db.get('SELECT * FROM cards')).toEqual(before)
    expect((await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM revlog'))!.n).toBe(0)
    expect(await undo(db)).toBeNull()
  })

  it('buries the other cards of the same note until tomorrow, and undo brings them back', async () => {
    const { db, deck } = await setup(0)
    const { cardIds } = await createNote(db, { type: 'cloze', deckId: deck, fields: { Text: '{{c1::a}} {{c2::b}}' } }, T0)
    await answerCard(db, cardIds[0], 3, T0)
    expect((await counts(db, deck, T0)).new).toBe(0)
    expect((await counts(db, deck, T0 + DAY)).new).toBe(1)
    await undo(db)
    expect((await counts(db, deck, T0)).new).toBe(2)
  })

  it('suspends a leech at the threshold', async () => {
    const { db, deck } = await setup(1)
    await saveOptions(db, deck, { leechThreshold: 2 })
    const cardId = (await db.get<{ id: number }>('SELECT id FROM cards'))!.id
    let t = T0
    await answerCard(db, cardId, 4, t)
    for (let i = 0; i < 2; i++) {
      t += 30 * DAY
      const res = await answerCard(db, cardId, 1, t) // lapse
      if (i === 1) expect(res).toMatchObject({ leech: true, suspended: true })
      await answerCard(db, cardId, 4, t + MIN) // relearn
    }
    const row = (await db.get<{ suspended: number; leech: number; tags: string }>('SELECT c.suspended, c.leech, n.tags FROM cards c JOIN notes n ON n.id = c.note_id'))!
    expect(row).toEqual({ suspended: 1, leech: 1, tags: 'leech' })
    expect(await counts(db, deck, t + 400 * DAY)).toEqual({ new: 0, learn: 0, review: 0 })
  })

  it('a parent deck includes its sub-decks, and options are inherited', async () => {
    const { db, deck } = await setup(1)
    const sub = await createDeck(db, 'Headlines', deck)
    await createNote(db, { type: 'basic', deckId: sub, fields: { Front: 'q', Back: 'a' } }, T0)
    expect((await counts(db, deck, T0)).new).toBe(2)
    expect((await counts(db, sub, T0)).new).toBe(1)
    await saveOptions(db, sub, { newPerDay: 7 })
    expect((await resolveOptions(db, deck)).options.newPerDay).toBe(7)
    expect((await resolveOptions(db, sub)).ownerId).toBe(deck)
  })

  it('deleting a deck removes its cards and notes', async () => {
    const { db, deck } = await setup(2)
    expect(await deleteDeck(db, deck)).toBe(2)
    expect((await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM notes'))!.n).toBe(0)
  })
})

describe('browse and stats', () => {
  it('filters by deck, state and text', async () => {
    const { db, deck } = await setup(3)
    const other = await createDeck(db, 'Other deck')
    await createNote(db, { type: 'basic', deckId: other, fields: { Front: 'elsewhere', Back: 'x' }, tags: 'headlines' }, T0)
    const ids = (await db.all<{ id: number }>('SELECT id FROM cards WHERE deck_id = ? ORDER BY id', deck)).map((r) => r.id)
    await answerCard(db, ids[0], 4, T0)
    await bulk(db, [ids[1]], 'suspend')
    expect((await browse(db, 'deck:Copywriting', 50, 0, T0)).total).toBe(3)
    expect((await browse(db, 'deck:"Other deck"', 50, 0, T0)).rows[0].question).toBe('elsewhere')
    expect((await browse(db, 'is:review', 50, 0, T0)).rows.map((r) => r.id)).toEqual([ids[0]])
    expect((await browse(db, 'is:suspended', 50, 0, T0)).rows[0].state).toBe('Suspended')
    expect((await browse(db, 'tag:headlines', 50, 0, T0)).total).toBe(1)
    expect((await browse(db, 'Q2', 50, 0, T0)).total).toBe(1)
    expect((await browse(db, 'deck:Nope', 50, 0, T0)).total).toBe(0)
  })

  it('reports today, the forecast and card counts', async () => {
    const { db, deck } = await setup(3)
    const ids = (await db.all<{ id: number }>('SELECT id FROM cards ORDER BY id')).map((r) => r.id)
    await answerCard(db, ids[0], 4, T0, 30_000)
    await answerCard(db, ids[1], 1, T0, 30_000)
    const s = await stats(db, deck, 0.9, T0)
    expect(s.today).toEqual({ cards: 2, minutes: 1, correctPct: 50 })
    expect(s.forecast[0]).toBe(1) // the learning card
    expect(s.forecastTotal).toBe(2)
    expect(s.cards.find((c) => c.label.startsWith('New'))?.count).toBe(1)
    expect(s.answers.map((a) => a.count)).toEqual([1, 0, 0, 1])
    expect(s.calendar.at(-1)?.count).toBe(2)
  })

  it('forget returns a card to new', async () => {
    const { db, deck } = await setup(1)
    const row = (await db.get<{ id: number; sched: string }>('SELECT id, sched FROM cards'))!
    await answerCard(db, row.id, 4, T0)
    await bulk(db, [row.id], 'forget', { resetSched: () => row.sched }, T0)
    expect((await counts(db, deck, T0 + DAY)).new).toBe(1)
  })
})

describe('options', () => {
  it('validates steps', () => {
    expect(parseSteps(' 1m  10m 1d ')).toEqual(['1m', '10m', '1d'])
    expect(() => parseSteps('ten')).toThrow('not a step')
  })
  it('refuses a retention outside the sensible range', async () => {
    const { db, deck } = await setup(0)
    await expect(saveOptions(db, deck, { desiredRetention: 0.5 })).rejects.toThrow('between 70% and 97%')
  })
})

describe("multiple choice", () => {
  it("uses custom Distractors when present and returns 4 shuffled choices with 1 correct", async () => {
    const { db, deck } = await setup(0)
    await createNote(db, {
      type: "basic",
      deckId: deck,
      fields: {
        Front: "Q?",
        Back: "Right answer",
        Distractors: JSON.stringify(["Wrong A", "Wrong B", "Wrong C"]),
      },
    }, T0)
    const n = await next(db, deck, T0)
    expect(n.card?.choices).toHaveLength(4)
    expect(n.card?.choices.filter((c) => c.correct)).toHaveLength(1)
    expect(n.card?.choices.find((c) => c.correct)?.text).toBe("Right answer")
  })

  it("auto-samples distractors from sibling cards when Distractors is omitted", async () => {
    const { db, deck } = await setup(4)
    const n = await next(db, deck, T0)
    expect(n.card?.choices).toHaveLength(4)
    expect(n.card?.choices.filter((c) => c.correct)).toHaveLength(1)
    expect(new Set(n.card?.choices.map((c) => c.text)).size).toBe(4)
  })
})
