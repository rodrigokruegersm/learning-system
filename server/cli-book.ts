// Add a book file everywhere it belongs: the Desktop "books" folder, the Mega Brain (as JSON an AI can read), and this app's library.
//   npm run book:add -- "/path/to/book.epub"
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { parseBook } from './books.ts'

const file = process.argv[2]
if (!file || !existsSync(file)) {
  console.error('Give the path to an EPUB, PDF or text file.')
  process.exit(1)
}
const shelf = process.env.LS_BOOKS_DIR ?? join(homedir(), 'Desktop', 'books')
const brain = process.env.LS_BRAIN_BOOKS ?? join(homedir(), 'Documents', 'Dev Projects', 'Active', 'MEGA BRAIN', '.brain', 'books')
const app = process.env.LS_APP_URL ?? 'http://localhost:4318'

const bytes = new Uint8Array(readFileSync(file))
const book = await parseBook(basename(file), bytes)
const slugify = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const shortTitle = book.title.split(/[:(]/)[0].trim()
const slug = slugify(`${shortTitle}-${book.author.split(/[,&]/)[0]}`).slice(0, 80)
const words = (s: string) => (s.match(/\S+/g) ?? []).length

mkdirSync(shelf, { recursive: true })
const shelfFile = join(shelf, `${shortTitle.replace(/[/:]/g, ' ')}${book.author ? ` - ${book.author.replace(/[/:]/g, ' ')}` : ''}${extname(file).toLowerCase()}`)
copyFileSync(file, shelfFile)

mkdirSync(join(brain, slug), { recursive: true })
const chapters = book.sections.map((s, i) => ({ n: i, title: s.title, words: words(s.text), text: s.text }))
const record = { id: slug, title: book.title, author: book.author, format: book.format, file: shelfFile, added: new Date().toISOString().slice(0, 10), words: chapters.reduce((a, c) => a + c.words, 0), chapters }
writeFileSync(join(brain, slug, 'book.json'), JSON.stringify(record, null, 2))

const indexPath = join(brain, '_INDEX.json')
type Entry = { id: string; title: string; author: string; words: number; chapters: { n: number; title: string; words: number }[]; path: string; added: string }
const index: { books: Entry[] } = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : { books: [] }
index.books = [...index.books.filter((b) => b.id !== slug), { id: slug, title: book.title, author: book.author, words: record.words, chapters: chapters.map(({ n, title, words: w }) => ({ n, title, words: w })), path: `${slug}/book.json`, added: record.added }].sort((a, b) => a.title.localeCompare(b.title))
writeFileSync(indexPath, JSON.stringify(index, null, 2))
if (!existsSync(join(brain, 'README.md')))
  writeFileSync(
    join(brain, 'README.md'),
    `# Books\n\nFull text of books Rodrigo owns, for AI agents to read. Kept out of git: the text is copyrighted and for personal use only.\n\n- \`_INDEX.json\`: every book with its chapter list and word counts. Read this first.\n- \`<id>/book.json\`: one book. \`chapters[n].text\` is the chapter's full text, paragraphs separated by blank lines.\n\nTo quote a book, use the author's words from \`text\` and name the chapter. Add a book with \`npm run book:add -- <file>\` in the learning-system project. The original files are in \`~/Desktop/books\`.\n`,
  )

let inApp = 'not added (the app is not running)'
try {
  const have = (await (await fetch(`${app}/api/books`)).json()) as { books: { id: number; title: string }[] }
  const same = have.books.find((b) => b.title === book.title)
  if (same) inApp = `already in the app: ${app}/library/${same.id}`
  else {
    const res = (await (await fetch(`${app}/api/books?name=${encodeURIComponent(basename(file))}`, { method: 'POST', body: bytes })).json()) as { id: number }
    inApp = `${app}/library/${res.id}`
  }
} catch {
  // The files are in place either way.
}
console.log(JSON.stringify({ title: book.title, author: book.author, chapters: chapters.length, words: record.words, shelf: shelfFile, brain: join(brain, slug, 'book.json'), app: inApp }, null, 1))
