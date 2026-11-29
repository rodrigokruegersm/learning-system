import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../api.ts'
import { Layout, Problem } from '../components/Layout.tsx'
import { useLoad } from '../hooks.ts'

export function Deck() {
  const id = Number(useParams().id)
  const nav = useNavigate()
  const { data, error, reload } = useLoad(() => api.deck(id), [id])
  const [mode, setMode] = useState<null | 'rename' | 'sub' | 'delete' | 'goal' | 'books'>(null)
  const library = useLoad(api.books, [])
  const [picked, setPicked] = useState<number[]>([])
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string | null>(null)

  const run = async (fn: () => Promise<unknown>, then?: () => void) => {
    try {
      await fn()
      setMode(null)
      setText('')
      setProblem(null)
      then ? then() : reload()
    } catch (e) {
      setProblem((e as Error).message)
    }
  }

  if (error) return <Layout width="w-640"><Problem message={error} /></Layout>
  if (!data) return <Layout width="w-640">{null}</Layout>
  const { deck, counts, total, books, learn } = data
  const due = counts.new + counts.learn + counts.review

  return (
    <Layout width="w-640">
      <div className="stack gap-32" style={{ paddingTop: 32 }}>
        <div className="stack gap-4">
          <span className="label">{deck.parentId ? deck.fullName.split(' › ').slice(0, -1).join(' › ') : 'Deck'}</span>
          <h1>{deck.name}</h1>
          {deck.goal && <p className="muted">{deck.goal}</p>}
        </div>
        <div className="row" style={{ gap: 56 }}>
          {(
            [
              [counts.new, 'New', 'c-new'],
              [counts.learn, 'Learning', 'c-learn'],
              [counts.review, 'To review', 'c-due'],
            ] as const
          ).map(([n, label, cls]) => (
            <div key={label} className="stack">
              <span className={`hero-num ${cls}`}>{n}</span>
              <span className="muted">{label}</span>
            </div>
          ))}
        </div>
        <div className="row">
          <button className="btn primary" disabled={!due} onClick={() => nav(`/study/${deck.id}`)}>
            Study now
          </button>
          <Link className="btn secondary" to={`/add?deck=${deck.id}`}>
            Add a card
          </Link>
          <Link className="btn quiet" to={`/decks/${deck.id}/options`}>
            Options
          </Link>
          <Link className="btn quiet" to={`/browse?q=${encodeURIComponent(`deck:"${deck.fullName}"`)}`}>
            Browse
          </Link>
        </div>
        {!due && <p className="muted">{total ? 'Nothing is due in this deck right now.' : 'This deck has no cards yet.'}</p>}
        <hr className="rule" />
        <div className="stack gap-16">
          <div className="between">
            <h2>Learn</h2>
            {books.length > 0 && (
              <button className="btn secondary" disabled={!learn.openIdeaId && !learn.hasMore} onClick={() => nav(`/learn/${deck.id}`)}>
                {learn.openIdeaId ? 'Continue the idea' : learn.doneToday ? 'Another new idea' : 'Learn a new idea'}
              </button>
            )}
          </div>
          {books.length === 0 && <p className="muted">Link a book you own and this deck can teach you from it, one idea at a time.</p>}
          {books.length > 0 && !learn.hasMore && !learn.openIdeaId && <p className="muted">You have reached the end of the linked books.</p>}
          {books.length > 0 && learn.doneToday > 0 && !learn.openIdeaId && <p className="small faint">You learned {learn.doneToday === 1 ? 'one idea' : `${learn.doneToday} ideas`} today. One a day is the plan.</p>}
          {books.map((b) => (
            <div key={b.id} className="between">
              <Link to={`/library/${b.id}`}>
                <span className="strong">{b.title}</span>
                {b.author && <span className="faint">{'   '}{b.author}</span>}
              </Link>
              <Link className="btn quiet" to={`/orient/${deck.id}/${b.id}`}>{b.oriented ? 'Open the grid' : b.orientationId ? 'Continue starting it' : 'Start this book'}</Link>
            </div>
          ))}
          <div className="row" style={{ marginLeft: -10 }}>
            <button className="btn quiet" onClick={() => { setMode('books'); setPicked(books.map((b) => b.id)) }}>{books.length ? 'Change books' : 'Link books'}</button>
            <button className="btn quiet" onClick={() => { setMode('goal'); setText(deck.goal) }}>{deck.goal ? 'Change the goal' : 'Set a goal'}</button>
          </div>
          {mode === 'goal' && (
            <form className="row" onSubmit={(e) => { e.preventDefault(); run(() => api.updateDeck(deck.id, { goal: text })) }}>
              <input className="input" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="What do you want to be able to do?" aria-label="Goal" />
              <button className="btn primary" type="submit">Save</button>
              <button className="btn quiet" type="button" onClick={() => setMode(null)}>Cancel</button>
            </form>
          )}
          {mode === 'books' && (
            <div className="stack gap-12">
              {library.data && library.data.books.length === 0 && <p className="muted">Your library is empty. <Link to="/library/add" style={{ textDecoration: 'underline' }}>Add a book</Link> first.</p>}
              <div className="stack">
                {library.data?.books.map((b) => (
                  <label key={b.id} className="choice">
                    <input type="checkbox" checked={picked.includes(b.id)} onChange={() => setPicked((p) => (p.includes(b.id) ? p.filter((x) => x !== b.id) : [...p, b.id]))} />
                    <span><span className="strong">{b.title}</span>{b.author && <span className="faint">{'   '}{b.author}</span>}</span>
                  </label>
                ))}
              </div>
              <div className="row">
                <button className="btn primary" onClick={() => run(() => api.updateDeck(deck.id, { bookIds: picked }))}>Save</button>
                <button className="btn quiet" onClick={() => setMode(null)}>Cancel</button>
              </div>
            </div>
          )}
          {learn.ideas.length > 0 && (
            <div className="stack">
              <span className="label" style={{ paddingBottom: 8 }}>Ideas learned</span>
              {learn.ideas.map((i) => (
                <div key={i.id} className="kv wide">
                  <span>{i.title}</span>
                  <span className="small faint">{i.book}  ·  {new Date(i.doneAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <hr className="rule" />
        <div className="stack gap-12">
          <p className="small faint">
            {total.toLocaleString()} {total === 1 ? 'card' : 'cards'}
            {deck.subDecks ? ` across ${deck.subDecks} ${deck.subDecks === 1 ? 'sub-deck' : 'sub-decks'}` : ''}.
          </p>
          <div className="row" style={{ marginLeft: -10 }}>
            <button className="btn quiet" onClick={() => { setMode('rename'); setText(deck.name) }}>Rename</button>
            <button className="btn quiet" onClick={() => { setMode('sub'); setText('') }}>Add a sub-deck</button>
            <button className="btn quiet danger" onClick={() => setMode('delete')}>Delete</button>
          </div>
          {(mode === 'rename' || mode === 'sub') && (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault()
                mode === 'rename' ? run(() => api.updateDeck(deck.id, { name: text })) : run(() => api.createDeck(text, deck.id), () => nav('/decks'))
              }}
            >
              <input className="input" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={mode === 'sub' ? 'Sub-deck name' : 'Deck name'} aria-label="Name" />
              <button className="btn primary" type="submit">{mode === 'rename' ? 'Rename' : 'Create'}</button>
              <button className="btn quiet" type="button" onClick={() => setMode(null)}>Cancel</button>
            </form>
          )}
          {mode === 'delete' && (
            <div className="notice stack gap-12">
              <p>
                Delete “{deck.name}” and its {total.toLocaleString()} {total === 1 ? 'card' : 'cards'}? This cannot be undone.
              </p>
              <div className="row">
                <button className="btn secondary danger" onClick={() => run(() => api.deleteDeck(deck.id), () => nav('/decks'))}>Delete deck and cards</button>
                <button className="btn quiet" onClick={() => setMode(null)}>Keep it</button>
              </div>
            </div>
          )}
          <Problem message={problem} />
        </div>
      </div>
    </Layout>
  )
}
