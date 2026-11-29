import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../api.ts'
import { Layout, Problem } from '../components/Layout.tsx'
import { useLoad } from '../hooks.ts'

export function Deck() {
  const id = Number(useParams().id)
  const nav = useNavigate()
  const { data, error, reload } = useLoad(() => api.deck(id), [id])
  const [mode, setMode] = useState<null | 'rename' | 'sub' | 'delete'>(null)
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
  const { deck, counts, total } = data
  const due = counts.new + counts.learn + counts.review

  return (
    <Layout width="w-640">
      <div className="stack gap-32" style={{ paddingTop: 32 }}>
        <div className="stack gap-4">
          <span className="label">{deck.parentId ? deck.fullName.split(' › ').slice(0, -1).join(' › ') : 'Deck'}</span>
          <h1>{deck.name}</h1>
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
