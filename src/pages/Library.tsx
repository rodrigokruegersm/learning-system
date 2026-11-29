import { useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api.ts'
import { Layout, Problem } from '../components/Layout.tsx'
import { useLoad } from '../hooks.ts'

const FORMAT: Record<string, string> = { epub: 'EPUB file', pdf: 'PDF file', text: 'Text file' }

export function Library() {
  const { data, error } = useLoad(api.books, [])
  const nav = useNavigate()
  return (
    <Layout width="w-1040">
      <div className="between">
        <div className="stack gap-4">
          <h1>Library</h1>
          <p className="muted">Books you own. Their text stays on this Mac.</p>
        </div>
        <Link className="btn primary" to="/library/add">
          Add a book
        </Link>
      </div>
      <Problem message={error} />
      {data && data.books.length === 0 && <p className="muted">No books yet. Add an EPUB or PDF you bought, then link it to a deck.</p>}
      {data && data.books.length > 0 && (
        <div className="table">
          <div className="thead label">
            <span className="grow">Book</span>
            <span className="col-m">Came in as</span>
            <span className="col-m">State</span>
            <span className="col-m">Deck</span>
          </div>
          {data.books.map((b) => (
            <div key={b.id} className="tr click" role="link" tabIndex={0} onClick={() => nav(`/library/${b.id}`)} onKeyDown={(e) => e.key === 'Enter' && nav(`/library/${b.id}`)}>
              <span className="grow stack">
                <span className="strong">{b.title}</span>
                {b.author && <span className="small faint">{b.author}</span>}
              </span>
              <span className="col-m small muted">{FORMAT[b.format] ?? b.format}</span>
              <span className="col-m small muted">
                Ready. {b.sections} {b.sections === 1 ? 'part' : 'parts'}
              </span>
              <span className={`col-m small ${b.decks.length ? 'muted' : 'faint'}`}>{b.decks.length ? b.decks.map((d) => d.name).join(', ') : 'Not linked'}</span>
            </div>
          ))}
        </div>
      )}
    </Layout>
  )
}

const KINDS = [
  { id: 'file', title: 'A file', text: 'EPUB or PDF without a store lock. Plain text works too.', ready: true },
  { id: 'paper', title: 'A paper book', text: 'Photograph the pages with your phone. Not built yet: it comes in the next phase.', ready: false },
  { id: 'audio', title: 'An audiobook file', text: 'MP3 or M4B you downloaded. Not built yet: it comes in the next phase.', ready: false },
  { id: 'store', title: 'Kindle, Apple Books or Audible', text: 'The store locks these and this app does not unlock them. Bring your exported notes, or the paper edition.', ready: false },
]

export function AddBook() {
  const nav = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const add = async (file: File | undefined) => {
    if (!file || busy) return
    setBusy(file.name)
    setProblem(null)
    try {
      const book = await api.addBook(file)
      nav(`/library/${book.id}?new=1`)
    } catch (e) {
      setProblem((e as Error).message)
      setBusy(null)
    }
  }

  return (
    <Layout width="w-720">
      <div className="stack gap-4">
        <h1>Add a book</h1>
        <p className="muted">A book you bought. How do you have it?</p>
      </div>
      <div className="stack">
        {KINDS.map((k) => (
          <label key={k.id} className={`choice ${k.ready ? '' : 'off'}`}>
            <input type="radio" name="kind" checked={k.id === 'file'} disabled={!k.ready} readOnly />
            <div className="stack gap-4">
              <span className="strong">{k.title}</span>
              <span className="muted">{k.text}</span>
            </div>
          </label>
        ))}
      </div>
      <div
        className={`drop ${over ? 'over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          add(e.dataTransfer.files[0])
        }}
      >
        <input ref={input} type="file" accept=".epub,.pdf,.txt,.md" hidden onChange={(e) => add(e.target.files?.[0])} />
        <button className="btn primary" onClick={() => input.current?.click()} disabled={!!busy}>
          {busy ? 'Reading the book…' : 'Choose a file'}
        </button>
        <span className="small faint">{busy ? busy : 'Or drop the file here.'}</span>
      </div>
      <Problem message={problem} />
      <div className="stack gap-8">
        <p className="small muted">The file and its full text stay on this Mac. When you learn, a few pages at a time go to the tutor so it can find the passage, along with what you write.</p>
        <p className="small faint">Copying a whole book for yourself is treated differently from country to country. You can bring in a whole book or only the chapters you need.</p>
      </div>
    </Layout>
  )
}

export function BookPage() {
  const id = Number(useParams().id)
  const [params] = useSearchParams()
  const nav = useNavigate()
  const { data, error, reload } = useLoad(() => api.book(id), [id])
  const decks = useLoad(api.decks, [])
  const [edit, setEdit] = useState(params.get('new') === '1')
  const [title, setTitle] = useState<string | null>(null)
  const [author, setAuthor] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const run = async (fn: () => Promise<unknown>, then: () => void) => {
    try {
      await fn()
      setProblem(null)
      then()
    } catch (e) {
      setProblem((e as Error).message)
    }
  }

  if (error) return <Layout width="w-720"><Problem message={error} /></Layout>
  if (!data) return <Layout width="w-720">{null}</Layout>
  const words = Math.round(data.chars / 6)
  const linked = new Set(data.decks.map((d) => d.id))
  const free = (decks.data?.decks ?? []).filter((d) => !linked.has(d.id))

  return (
    <Layout width="w-720">
      <div className="stack gap-4">
        <span className="label">
          <Link to="/library">Library</Link>
        </span>
        {edit ? (
          <form
            className="stack gap-12"
            onSubmit={(e) => {
              e.preventDefault()
              run(() => api.updateBook(id, { title: title ?? data.title, author: author ?? data.author }), () => { setEdit(false); reload() })
            }}
          >
            <label className="field">
              <span>Title</span>
              <input className="input" autoFocus value={title ?? data.title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="field">
              <span>Author</span>
              <input className="input" value={author ?? data.author} onChange={(e) => setAuthor(e.target.value)} />
            </label>
            <div className="row">
              <button className="btn primary" type="submit">Save</button>
              <button className="btn quiet" type="button" onClick={() => setEdit(false)}>Cancel</button>
            </div>
          </form>
        ) : (
          <>
            <h1>{data.title}</h1>
            {data.author && <p className="muted">{data.author}</p>}
          </>
        )}
      </div>
      <p className="small faint">
        {FORMAT[data.format] ?? data.format}. {data.sections.length} {data.sections.length === 1 ? 'part' : 'parts'}, about {words.toLocaleString()} words.
      </p>
      <div className="row">
        <button
          className="btn primary"
          onClick={() =>
            run(async () => {
              // A book is started inside a deck. One is made for it if it has none.
              const deckId = data.decks[0]?.id ?? (await api.createDeck(data.title, null, { bookIds: [id] })).id
              nav(`/orient/${deckId}/${id}`)
            }, () => undefined)
          }
        >
          {data.decks.length ? 'Start or open this book' : 'Start this book'}
        </button>
      </div>
      <div className="stack gap-12">
        <h2>Decks</h2>
        {data.decks.length === 0 && <p className="muted">Not linked to a deck yet. Link it, and the deck can teach you from it.</p>}
        {data.decks.map((d) => (
          <div key={d.id} className="between">
            <Link to={`/decks/${d.id}`} className="strong">{d.name}</Link>
          </div>
        ))}
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {free.length > 0 && (
            <select
              className="input"
              style={{ width: 260 }}
              value=""
              aria-label="Link to a deck"
              onChange={(e) => {
                const deckId = Number(e.target.value)
                if (deckId) run(async () => api.updateDeck(deckId, { bookIds: [...(await api.deck(deckId)).books.map((b) => b.id), id] }), reload)
              }}
            >
              <option value="">Link to a deck…</option>
              {free.map((d) => (
                <option key={d.id} value={d.id}>{'   '.repeat(d.depth) + d.name}</option>
              ))}
            </select>
          )}
          <Link className="btn secondary" to={`/decks/new?book=${id}`}>New deck from this book</Link>
        </div>
      </div>
      <div className="stack gap-12">
        <h2>Contents</h2>
        <div className="table">
          {data.sections.map((s) => (
            <Link key={s.ord} to={`/library/${id}/read/${s.ord}`} className="tr click">
              <span className="grow">{s.title}</span>
              <span className="small faint">{Math.max(1, Math.round(s.chars / 6 / 230))} min</span>
            </Link>
          ))}
        </div>
      </div>
      <div className="row" style={{ marginLeft: -10 }}>
        {!edit && <button className="btn quiet" onClick={() => setEdit(true)}>Edit title and author</button>}
        <button className="btn quiet danger" onClick={() => setConfirm(true)}>Remove from library</button>
      </div>
      {confirm && (
        <div className="notice stack gap-12">
          <p>Remove “{data.title}” and its text from this Mac? Cards you already made from it stay.</p>
          <div className="row">
            <button className="btn secondary danger" onClick={() => run(() => api.deleteBook(id), () => nav('/library'))}>Remove the book</button>
            <button className="btn quiet" onClick={() => setConfirm(false)}>Keep it</button>
          </div>
        </div>
      )}
      <Problem message={problem} />
    </Layout>
  )
}

export function Reader() {
  const { id, ord } = useParams()
  const bookId = Number(id)
  const n = Number(ord)
  const [params] = useSearchParams()
  const back = params.get('back')
  const { data, error } = useLoad(() => api.section(bookId, n), [bookId, n])
  const q = back ? `?back=${encodeURIComponent(back)}` : ''
  return (
    <Layout width="w-720">
      <Problem message={error} />
      {data && (
        <>
          <div className="stack gap-4">
            <span className="label">
              <Link to={back ?? `/library/${bookId}`}>{back ? 'Back to your session' : data.book.title}</Link>
            </span>
            <h2>{data.title}</h2>
          </div>
          <div className="reader">{data.text}</div>
          <div className="between">
            {n > 0 ? <Link className="btn quiet" to={`/library/${bookId}/read/${n - 1}${q}`}>Previous</Link> : <span />}
            {n < data.last ? <Link className="btn secondary" to={`/library/${bookId}/read/${n + 1}${q}`}>Next</Link> : <span />}
          </div>
        </>
      )}
    </Layout>
  )
}
