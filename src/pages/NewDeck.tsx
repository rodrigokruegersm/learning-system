import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../api.ts'
import { Layout, Problem } from '../components/Layout.tsx'
import { useLoad } from '../hooks.ts'

export function NewDeck() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const first = Number(params.get('book')) || null
  const books = useLoad(api.books, [])
  const [goal, setGoal] = useState('')
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<number[]>(first ? [first] : [])
  const [problem, setProblem] = useState<string | null>(null)

  const create = async () => {
    try {
      const { id } = await api.createDeck(name, null, { goal, bookIds: picked })
      nav(`/decks/${id}`)
    } catch (e) {
      setProblem((e as Error).message)
    }
  }
  const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  return (
    <Layout width="w-640">
      <h1>New deck</h1>
      <form
        className="stack gap-24"
        onSubmit={(e) => {
          e.preventDefault()
          create()
        }}
      >
        <label className="field">
          <span>What do you want to be able to do?</span>
          <input className="input" autoFocus value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Write a sales page that converts cold traffic" />
        </label>
        <label className="field">
          <span>Name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Copywriting" />
        </label>
        <div className="field">
          <span>Books</span>
          {books.data && books.data.books.length === 0 && (
            <p className="muted">
              Your library is empty. You can <Link to="/library/add" style={{ textDecoration: 'underline' }}>add a book</Link> first, or link one later.
            </p>
          )}
          <div className="stack">
            {books.data?.books.map((b) => (
              <label key={b.id} className="choice">
                <input type="checkbox" checked={picked.includes(b.id)} onChange={() => toggle(b.id)} />
                <span>
                  <span className="strong">{b.title}</span>
                  {b.author && <span className="faint">{'   '}{b.author}</span>}
                </span>
              </label>
            ))}
          </div>
        </div>
        <div className="row">
          <button className="btn primary" type="submit">Create deck</button>
          <Link className="btn quiet" to="/decks">Cancel</Link>
        </div>
        <Problem message={problem} />
        <p className="small faint">The goal decides which ideas the tutor picks from the books. You learn one new idea at a time, and its cards join your reviews.</p>
      </form>
    </Layout>
  )
}
