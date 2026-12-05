import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { createApp } from '../server/app.ts'
import { htmlToText, parseBook, saveBook, setDeckBooks } from '../server/books.ts'
import { openDb } from '../server/db.ts'
import { createDeck } from '../server/decks.ts'
import { explain, finish, learnState, locate, lockGuess, nextIdea, skipIdea, takeChunk } from '../server/learn.ts'
import type { Tutor } from '../server/tutor.ts'

const PASSAGE = 'Advertising is salesmanship in print. Its principles are the principles of a good salesman, so an ad is judged the way a salesman is judged: by what it sells. An ad that wins praise and sells nothing has failed at its only job, however clever it looks.'
const filler = (n: number) => Array.from({ length: n }, (_, i) => `Paragraph ${i} is plain filler about the weather on day ${i}, and it argues for nothing at all.`).join('\n\n')
const CHAPTER = `${filler(6)}\n\n${PASSAGE}\n\n${filler(6)}`

function epub(lock = false) {
  const files: Record<string, Uint8Array> = {
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'),
    'OEBPS/content.opf': strToU8(
      `<package><metadata><dc:title>Selling in Print</dc:title><dc:creator>A. Writer</dc:creator></metadata>
       <manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/><item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
       <spine><itemref idref="cover"/><itemref idref="c1"/></spine></package>`,
    ),
    'OEBPS/toc.ncx': strToU8('<ncx><navMap><navPoint><navLabel><text>1. Just Salesmanship</text></navLabel><content src="text/ch1.xhtml#a"/></navPoint></navMap></ncx>'),
    'OEBPS/cover.xhtml': strToU8('<html><body><p>Cover</p></body></html>'),
    'OEBPS/text/ch1.xhtml': strToU8(`<html><head><title>x</title><style>p{}</style></head><body><h1>Chapter</h1>${CHAPTER.split('\n\n').map((p) => `<p>${p.replace('salesman is', 'salesman&nbsp;is')}</p>`).join('\n')}</body></html>`),
  }
  if (lock) files['META-INF/encryption.xml'] = strToU8('<encryption><EncryptedData><CipherData><CipherReference URI="OEBPS/text/ch1.xhtml"/></CipherData></EncryptedData></encryption>')
  return zipSync(files)
}

/** A stand-in tutor that answers from a script and records what it was asked. */
function fakeTutor(script: Record<string, unknown>[]): Tutor & { prompts: string[] } {
  const prompts: string[] = []
  return {
    mode: 'api',
    prompts,
    ask: async ({ prompt, schema }) => {
      prompts.push(prompt)
      const next = script.shift()
      if (!next) throw new Error('unexpected tutor call')
      return schema.parse(next)
    },
  }
}

const pick = { skip: false, title: 'Ads are judged by sales', passage_start: 'Advertising is salesmanship in print.', passage_end: 'however clever it looks.', question: 'Two ads: one praised, one plain. How do you choose?', rubric: ['An ad is a salesman', 'Judge it by sales, not praise'] }
const grade = {
  criteria: [{ criterion: 'An ad is a salesman', met: true, note: '' }, { criterion: 'Judge it by sales, not praise', met: false, note: 'What is the ad measured by?' }],
  limits_note: 'Reasonable.',
  verdict: 'partly',
  cards: [
    { type: 'basic', front: 'By what is an ad judged?', back: 'By what it sells.' },
    { type: 'cloze', front: 'Advertising is {{c1::salesmanship}} in print.', back: '' },
    { type: 'cloze', front: 'A cloze with nothing hidden.', back: '' },
    { type: 'case', front: 'A praised ad sells nothing. Keep it?', back: 'No. It failed its job.' },
  ],
}

async function setup() {
  const db = openDb(':memory:')
  const deck = await createDeck(db, 'Copywriting')
  const book = await saveBook(db, await parseBook('selling.epub', epub()))
  await setDeckBooks(db, deck, [book])
  return { db, deck, book }
}

describe('books', () => {
  it('reads an EPUB into chapters named from its table of contents', async () => {
    const p = await parseBook('selling.epub', epub())
    expect(p.title).toBe('Selling in Print')
    expect(p.author).toBe('A. Writer')
    expect(p.sections).toHaveLength(1) // the cover is too short to keep
    expect(p.sections[0].title).toBe('1. Just Salesmanship')
    expect(p.sections[0].text).toContain('judged the way a salesman is judged')
    expect(p.sections[0].text).not.toContain('<p>')
  })
  it('refuses a store-locked book instead of unlocking it', async () => {
    await expect(parseBook('locked.epub', epub(true))).rejects.toThrow(/locked/)
    await expect(parseBook('book.azw3', new Uint8Array([1, 2, 3]))).rejects.toThrow(/locked/)
  })
  it('splits plain text on chapter headings', async () => {
    const p = await parseBook('My_notes.txt', new TextEncoder().encode(`# One\n${filler(4)}\n\n# Two\n${filler(4)}`))
    expect(p.title).toBe('My notes')
    expect(p.sections.map((s) => s.title)).toEqual(['One', 'Two'])
  })
  it('turns markup into paragraphs', () => {
    expect(htmlToText('<body><p>A &amp; B</p><script>x()</script><p>C&#8217;s</p></body>')).toBe('A & B\n\nC\u2019s')
  })
})

describe('finding the passage', () => {
  it('matches anchors despite quote and spacing differences', () => {
    const text = 'Before. \u201cAds  sell,\u201d he said \u2014\nand nothing else matters to the owner. After.'
    const span = locate(text, '"Ads sell," he said -', 'matters to the owner.')!
    expect(text.slice(span[0], span[1])).toBe('\u201cAds  sell,\u201d he said \u2014\nand nothing else matters to the owner.')
    expect(locate(text, 'words that are not there', 'matters to the owner.')).toBeNull()
  })
  it('cuts long sections at a paragraph', () => {
    const text = filler(200)
    const c = takeChunk(text, 0, 2000)
    expect(c.text.length).toBeLessThanOrEqual(2000)
    expect(text.slice(c.end).startsWith('\n\n')).toBe(true)
  })
})

describe('learning an idea', () => {
  it('goes from guess to cards, showing only the author\u2019s words', async () => {
    const { db, deck } = await setup()
    const tutor = fakeTutor([pick, { gap: 'You judged by attention. What does the author judge by?' }, grade])
    let idea = await nextIdea(db, tutor, deck)
    expect(idea.question).toContain('Two ads')
    expect(idea.passage).toBeNull() // hidden until the guess is locked
    expect(idea.title).toBeNull()
    expect((await nextIdea(db, tutor, deck)).id).toBe(idea.id) // resumes instead of picking another

    await expect(explain(db, tutor, idea.id, 'An ad is a salesman in print.', '')).rejects.toThrow(/guess/)
    idea = await lockGuess(db, tutor, idea.id, 'Run the clever one.')
    expect(idea.passage).toBe(PASSAGE) // sliced from the book, not written by the tutor
    expect(idea.gap).toContain('attention')
    expect((await lockGuess(db, tutor, idea.id, 'A different guess')).guess).toBe('Run the clever one.')

    idea = await explain(db, tutor, idea.id, 'Um an\u00fancio \u00e9 um vendedor; eu julgo pelo que ele vende.', 'Marca.')
    expect(idea.feedback!.verdict).toBe('partly')
    expect(idea.feedback!.cards.map((c) => c.type)).toEqual(['basic', 'cloze', 'case']) // capped at three; the empty cloze is dropped
    expect(tutor.prompts[2]).toContain('1. An ad is a salesman')

    const res = await finish(db, idea.id, idea.feedback!.cards.slice(0, 2))
    expect(res.added).toBe(2)
    const cards = await db.all<{ front: string; source: string; tags: string }>('SELECT c.front, n.source, n.tags FROM cards c JOIN notes n ON n.id = c.note_id WHERE c.deck_id = ?', deck)
    expect(cards).toHaveLength(2)
    expect(cards[0].source).toBe('Selling in Print, 1. Just Salesmanship')
    expect(cards[1].front).toContain('[...]')
    const state = await learnState(db, deck)
    expect(state.openIdeaId).toBeNull()
    expect(state.doneToday).toBe(1)
    expect(state.ideas[0].title).toBe('Ads are judged by sales')
    await expect(finish(db, idea.id, [])).rejects.toThrow(/closed/)
  })

  it('moves on when the tutor skips or misquotes, and stops at the end of the book', async () => {
    const { db, deck } = await setup()
    const tutor = fakeTutor([{ ...pick, passage_start: 'This sentence is not in the book at all.' }])
    await expect(nextIdea(db, tutor, deck)).rejects.toThrow(/end of the books/)
    expect((await learnState(db, deck)).hasMore).toBe(false)
  })

  it('continues after the last passage and tells the tutor what is already known', async () => {
    const { db, deck } = await setup()
    const tutor = fakeTutor([pick, { ...pick, skip: true }])
    const idea = await nextIdea(db, tutor, deck)
    await skipIdea(db, idea.id)
    await expect(nextIdea(db, tutor, deck)).rejects.toThrow(/end of the books/)
    expect(tutor.prompts[1]).toContain('Already learned: Ads are judged by sales')
    expect(tutor.prompts[1]).not.toContain('Advertising is salesmanship in print')
  })
})

describe('api', () => {
  it('takes an uploaded book and links it to a new deck', async () => {
    const db = openDb(':memory:')
    const app = createApp({ db, mediaDir: '/tmp/none', tutor: fakeTutor([pick]) })
    const up = await app.request('/api/books?name=selling.epub', { method: 'POST', body: epub() })
    const book = (await up.json()) as { id: number; sections: number }
    expect(book.sections).toBe(1)
    const made = await app.request('/api/decks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Copy', goal: 'Write ads that sell', bookIds: [book.id] }) })
    const { id } = (await made.json()) as { id: number }
    const deck = (await (await app.request(`/api/decks/${id}`)).json()) as { deck: { goal: string }; books: { title: string }[]; learn: { hasMore: boolean } }
    expect(deck.deck.goal).toBe('Write ads that sell')
    expect(deck.books[0].title).toBe('Selling in Print')
    expect(deck.learn.hasMore).toBe(true)
    const idea = (await (await app.request(`/api/learn/${id}/next`, { method: 'POST' })).json()) as { question: string; passage: null }
    expect(idea.question).toContain('Two ads')
    const bad = await app.request('/api/books?name=x.docx', { method: 'POST', body: new Uint8Array([1, 2, 3]) })
    expect(bad.status).toBe(400)
    const today = (await (await app.request('/api/today')).json()) as { learn: { inProgress: boolean }[] }
    expect(today.learn[0].inProgress).toBe(true)
  })
})
