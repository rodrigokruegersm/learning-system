import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDb } from './db.ts'
import { createDeck } from './decks.ts'
import { createNote } from './notes.ts'

// A small starter deck so there is something of your own to review on day one. Delete it whenever you like.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = process.env.LS_DATA_DIR ? resolve(process.env.LS_DATA_DIR) : join(root, 'data')
const db = openDb(join(dataDir, 'learning-system.db'))

if (await db.get("SELECT 1 FROM decks WHERE name = 'Copywriting' AND parent_id IS NULL")) {
  console.log('A Copywriting deck already exists. Nothing was added.')
  process.exit(0)
}

const copy = await createDeck(db, 'Copywriting')
const awareness = await createDeck(db, 'Awareness', copy)
const headlines = await createDeck(db, 'Headlines', copy)
const schwartz = 'Breakthrough Advertising, ch. 2'
const hopkins = 'Scientific Advertising, ch. 2'

await createNote(db, { type: 'cloze', deckId: awareness, source: schwartz, tags: 'awareness', fields: { Text: 'The five stages of awareness, from coldest to warmest: unaware, {{c1::problem aware}}, {{c2::solution aware}}, {{c3::product aware}}, most aware.' } })
await createNote(db, { type: 'basic', deckId: awareness, source: schwartz, tags: 'awareness', fields: { Front: 'Your prospect feels the problem but does not know that anything solves it. Which stage of awareness is this, and what should the headline lead with?', Back: 'Problem aware. Lead with the problem, named the way they feel it, then show that a solution exists.' } })
await createNote(db, { type: 'basic', deckId: awareness, source: schwartz, tags: 'awareness', fields: { Front: 'Your prospect already knows your product and wants it. What is left for the headline to do?', Back: 'Very little: this is the most aware stage. State the product and the offer, such as the price or the deal.' } })
await createNote(db, { type: 'basic', deckId: headlines, source: hopkins, tags: 'principles', fields: { Front: 'Hopkins: by what standard should every advertising question be answered?', Back: 'The salesman\u2019s standard. Advertising is salesmanship, so judge an ad the way you would judge a salesman: by what it sells.' } })
await createNote(db, { type: 'basic', deckId: headlines, source: 'Ogilvy on Advertising', tags: 'headlines', fields: { Front: 'According to Ogilvy, how many more people read the headline than the body copy?', Back: 'About five times as many. So most of the money is spent on the headline.' } })
await createNote(db, { type: 'case', deckId: headlines, source: hopkins, tags: 'principles', fields: { Front: 'You have two versions of an ad. People praise the clever one. The plain one reads like a salesman talking. How do you decide which to run?', Back: 'Not by praise. Run both and keep the one that sells more.' } })

console.log('Added a Copywriting starter deck with 8 cards in two sub-decks.')
