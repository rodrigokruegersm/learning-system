import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type ImportSummary } from '../api.ts'
import { Layout, Problem } from '../components/Layout.tsx'
import { useLoad } from '../hooks.ts'

function Count({ n, cls }: { n: number; cls: string }) {
  return <span className={`col-n num ${n ? cls : 'c-zero'}`}>{n}</span>
}

export function Decks() {
  const { data, error, reload } = useLoad(api.decks, [])
  const anki = useLoad(api.anki, [])
  const nav = useNavigate()
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [summary, setSummary] = useState<ImportSummary | null>(null)

  const create = async () => {
    try {
      await api.createDeck(name, null)
      setName('')
      setCreating(false)
      setProblem(null)
      reload()
    } catch (e) {
      setProblem((e as Error).message)
    }
  }

  const runImport = async () => {
    setImporting(true)
    setProblem(null)
    try {
      setSummary(await api.importAnki())
      reload()
      anki.reload()
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setImporting(false)
    }
  }

  const s = data?.studied
  const hasAnki = !!anki.data?.profiles.length

  return (
    <Layout>
      <div className="between">
        <h1>Decks</h1>
        <div className="row gap-8">
          {hasAnki && (
            <button className="btn quiet" onClick={runImport} disabled={importing}>
              {importing ? 'Importing…' : anki.data?.lastImport ? 'Update from Anki' : 'Import from Anki'}
            </button>
          )}
          <button className="btn secondary" onClick={() => nav('/decks/new')}>
            Create deck
          </button>
        </div>
      </div>
      <Problem message={error ?? problem} />
      {summary && (
        <p className="notice">
          {summary.cards
            ? `Imported ${summary.cards.toLocaleString()} cards in ${summary.decks} ${summary.decks === 1 ? 'deck' : 'decks'}, with ${summary.media.toLocaleString()} images and sounds and ${summary.reviews} past reviews. Anki itself was not changed.`
            : `Nothing new in Anki. All ${summary.alreadyHad.toLocaleString()} cards are already here.`}
        </p>
      )}
      {creating && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            create()
          }}
        >
          <input className="input" autoFocus placeholder="Deck name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Deck name" />
          <button className="btn primary" type="submit">
            Create
          </button>
          <button className="btn quiet" type="button" onClick={() => setCreating(false)}>
            Cancel
          </button>
        </form>
      )}
      {data && data.decks.length === 0 && !creating && <p className="muted">No decks yet. {hasAnki ? 'Import your Anki collection or create a deck.' : 'Create a deck to begin.'}</p>}
      {data && data.decks.length > 0 && (
        <div className="table">
          <div className="thead label">
            <span className="grow">Deck</span>
            <span className="col-n">New</span>
            <span className="col-n">Learn</span>
            <span className="col-n">Due</span>
          </div>
          {data.decks.map((d) => (
            <div key={d.id} className="tr click" role="link" tabIndex={0} onClick={() => nav(`/decks/${d.id}`)} onKeyDown={(e) => e.key === 'Enter' && nav(`/decks/${d.id}`)}>
              <span className="grow row" style={{ paddingLeft: d.depth * 24 }}>
                <span className={d.depth ? '' : 'strong'}>{d.name}</span>
                {d.origin === 'anki' && d.depth === 0 && <span className="small faint">from Anki</span>}
              </span>
              <Count n={d.counts.new} cls="c-new" />
              <Count n={d.counts.learn} cls="c-learn" />
              <Count n={d.counts.review} cls="c-due" />
            </div>
          ))}
        </div>
      )}
      {s && (
        <p className="small faint">
          {s.cards ? `Studied ${s.cards} ${s.cards === 1 ? 'card' : 'cards'} in ${Math.max(1, Math.round(s.seconds / 60))} ${Math.round(s.seconds / 60) <= 1 ? 'minute' : 'minutes'} today (${Math.round(s.seconds / s.cards)}s/card).` : 'No cards studied today yet.'}
        </p>
      )}
    </Layout>
  )
}
