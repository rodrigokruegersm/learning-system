import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type SavedItem } from '../api.ts'
import { Layout, Problem } from '../components/Layout.tsx'
import { useLoad } from '../hooks.ts'
import { Ink } from '../ink.tsx'

const TYPES: [SavedItem['type'] | 'all', string][] = [['all', 'Everything'], ['visual', 'Images'], ['note', 'Notes'], ['highlight', 'Highlights'], ['drawing', 'Drawings']]

/** Everything the reader or the AI put on a page, in the order of the books. */
export function Saved() {
  const { data, error } = useLoad(api.saved, [])
  const [type, setType] = useState<SavedItem['type'] | 'all'>('all')
  const [book, setBook] = useState(0)
  const items = (data?.items ?? []).filter((i) => (type === 'all' || i.type === type) && (!book || i.mark.bookId === book))

  return (
    <Layout width="w-1040">
      <div className="stack gap-4">
        <h1>Saved</h1>
        <p className="muted">Highlights, notes, drawings and images from your books. Each one opens the page it is on.</p>
      </div>
      <Problem message={error} />
      {data && data.items.length === 0 && (
        <div className="stack gap-16">
          <p className="muted">Nothing saved yet. Open a chapter, select a sentence, or pick up a pen.</p>
          <div className="row"><Link className="btn primary" to="/library">Open a book</Link></div>
        </div>
      )}
      {data && data.items.length > 0 && (
        <>
          <div className="between" style={{ flexWrap: 'wrap' }}>
            <div className="seg">
              {TYPES.map(([t, label]) => (
                <button key={t} className={type === t ? 'on' : ''} onClick={() => setType(t)}>{label} {data.items.filter((i) => (t === 'all' || i.type === t) && (!book || i.mark.bookId === book)).length}</button>
              ))}
            </div>
            {data.books.length > 1 && (
              <select className="input" style={{ width: 280 }} value={book} onChange={(e) => setBook(Number(e.target.value))} aria-label="Book">
                <option value={0}>All books</option>
                {data.books.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
              </select>
            )}
          </div>
          {items.length === 0 && <p className="muted">None of these yet.</p>}
          {data.books.filter((b) => items.some((i) => i.mark.bookId === b.id)).map((b) => {
            const mine = items.filter((i) => i.mark.bookId === b.id)
            const chapters = [...new Set(mine.map((i) => i.mark.ord))]
            return (
              <section key={b.id} className="stack gap-32">
                <h2>{b.title}</h2>
                {chapters.map((ord) => {
                  const here = mine.filter((i) => i.mark.ord === ord)
                  return (
                    <div key={ord} className="stack gap-16">
                      <span className="label"><Link to={`/library/${b.id}/read/${ord}`}>{here[0].section}</Link></span>
                      <div className="saved-grid">{here.map((i) => <Item key={i.mark.id} i={i} />)}</div>
                    </div>
                  )
                })}
              </section>
            )
          })}
        </>
      )}
    </Layout>
  )
}

function Item({ i }: { i: SavedItem }) {
  const m = i.mark
  const to = `/library/${m.bookId}/read/${m.ord}?mark=${m.id}`
  if (i.type === 'visual')
    return (
      <Link to={to} className="saved wide">
        <div className="clip"><img src={`/api/marks/${m.id}/image`} alt={m.body} /></div>
        <span className="strong">{m.title}</span>
        <p className="saved-quote small-q">{m.quote.length > 200 ? `${m.quote.slice(0, 200)}…` : m.quote}</p>
      </Link>
    )
  if (i.type === 'drawing')
    return (
      <Link to={to} className="saved wide">
        <div className="clip"><div className="clip-in"><div className="block reader-p"><p>{i.under}</p><Ink strokes={i.strokes} /></div></div></div>
        <span className="faint">Drawing</span>
      </Link>
    )
  return (
    <Link to={to} className="saved">
      <p className="saved-quote"><mark className={`m-${m.color}`}>{m.quote.length > 420 ? `${m.quote.slice(0, 420)}…` : m.quote}</mark></p>
      {m.body && <p>{m.body}</p>}
      {m.cards > 0 && <span className="faint small">In your reviews</span>}
      {m.body && m.by === 'ai' && <span className="faint small">AI</span>}
    </Link>
  )
}
