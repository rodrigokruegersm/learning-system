import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api, type BrowseRow } from '../api.ts'
import { Layout, Problem } from '../components/Layout.tsx'
import { deckOptions, useLoad } from '../hooks.ts'

function due(ts: number | null, state: string): string {
  if (ts === null || state === 'New') return ''
  const days = Math.round((new Date(ts).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000)
  if (state === 'Learning' && days <= 0) return 'Today'
  if (days === 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  if (days < 0) return `${interval(-days)} ago`
  return new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: days > 300 ? 'numeric' : undefined })
}

function interval(days: number): string {
  if (!days) return ''
  if (days < 30) return `${Math.max(1, Math.round(days))}d`
  if (days < 365) return `${(days / 30).toFixed(1).replace(/\.0$/, '')}mo`
  return `${(days / 365).toFixed(1).replace(/\.0$/, '')}y`
}

const STATES: [string, string][] = [
  ['is:new', 'New'],
  ['is:learn', 'Learning'],
  ['is:review', 'Review'],
  ['is:due', 'Due'],
  ['is:suspended', 'Suspended'],
  ['is:leech', 'Leeches'],
]

export function Browse() {
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const q = params.get('q') ?? ''
  const [text, setText] = useState(q)
  const [rows, setRows] = useState<BrowseRow[]>([])
  const [total, setTotal] = useState(0)
  const [sel, setSel] = useState<Set<number>>(new Set())
  const [problem, setProblem] = useState<string | null>(null)
  const [moving, setMoving] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const decks = useLoad(api.decks, [])

  const load = (offset = 0) =>
    api.browse(q, offset).then(
      (r) => {
        setRows((old) => (offset ? [...old, ...r.rows] : r.rows))
        setTotal(r.total)
        setProblem(null)
        if (!offset) setSel(new Set())
      },
      (e: Error) => setProblem(e.message),
    )

  useEffect(() => {
    setText(q)
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  // Search as you type, after a short pause.
  useEffect(() => {
    if (text === q) return
    const t = setTimeout(() => setParams(text ? { q: text } : {}), 250)
    return () => clearTimeout(t)
  }, [text, q, setParams])

  const toggle = (id: number, range: boolean) => {
    const next = new Set(sel)
    if (range && sel.size) {
      const ids = rows.map((r) => r.id)
      const last = ids.indexOf([...sel].at(-1) as number)
      const [a, b] = [Math.min(last, ids.indexOf(id)), Math.max(last, ids.indexOf(id))]
      for (const x of ids.slice(a, b + 1)) next.add(x)
    } else if (next.has(id)) next.delete(id)
    else next.add(id)
    setSel(next)
    setConfirming(false)
  }

  const act = async (action: string, deckId?: number) => {
    try {
      await api.bulk([...sel], action, deckId)
      setMoving(false)
      setConfirming(false)
      await load()
      decks.reload()
    } catch (e) {
      setProblem((e as Error).message)
    }
  }

  const filter = (token: string) => setParams({ q: token })
  const one = sel.size === 1 ? rows.find((r) => sel.has(r.id)) : undefined

  return (
    <Layout width="w-1240">
      <div className="stack gap-16" style={{ marginTop: -24 }}>
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search. Try deck:Copywriting, is:due, tag:headlines, or any words" aria-label="Search cards" style={{ fontSize: 15 }} />
        <Problem message={problem} />
        <div className="row" style={{ alignItems: 'flex-start', gap: 40 }}>
          <aside className="stack" style={{ width: 190, flex: 'none', gap: 18 }}>
            <div className="side-group">
              <span className="label">Decks</span>
              <button className={q === '' ? 'on' : ''} onClick={() => setParams({})}>Whole collection</button>
              {(decks.data?.decks ?? []).map((d) => {
                const token = `deck:"${d.name}"`
                return (
                  <button key={d.id} className={q === token ? 'on' : ''} style={{ paddingLeft: d.depth * 12 }} onClick={() => filter(token)}>
                    {d.name}
                  </button>
                )
              })}
            </div>
            <div className="side-group">
              <span className="label">State</span>
              {STATES.map(([token, label]) => (
                <button key={token} className={q === token ? 'on' : ''} onClick={() => filter(token)}>{label}</button>
              ))}
            </div>
            <div className="side-group">
              <span className="label">Added</span>
              <button className={q === 'added:1' ? 'on' : ''} onClick={() => filter('added:1')}>Today</button>
              <button className={q === 'added:7' ? 'on' : ''} onClick={() => filter('added:7')}>Last 7 days</button>
            </div>
          </aside>
          <div className="grow stack gap-12">
            <div className="table">
              <div className="thead label" style={{ padding: '0 10px 10px' }}>
                <span className="grow">Question</span>
                <span style={{ width: 210 }}>Deck</span>
                <span style={{ width: 92 }}>State</span>
                <span style={{ width: 84 }}>Due</span>
                <span style={{ width: 64 }}>Interval</span>
                <span style={{ width: 52 }}>Lapses</span>
              </div>
              {rows.map((r) => (
                <div
                  key={r.id}
                  className={`tr click ${sel.has(r.id) ? 'sel' : ''}`}
                  style={{ padding: '11px 10px' }}
                  role="row"
                  aria-selected={sel.has(r.id)}
                  tabIndex={0}
                  onClick={(e) => toggle(r.id, e.shiftKey)}
                  onDoubleClick={() => nav(`/edit/${r.noteId}?card=${r.id}&back=${encodeURIComponent(`/browse?q=${encodeURIComponent(q)}`)}`)}
                  onKeyDown={(e) => e.key === 'Enter' && toggle(r.id, e.shiftKey)}
                >
                  <span className="grow">{r.question || <span className="faint">(empty)</span>}</span>
                  <span className="small muted" style={{ width: 210 }}>{r.deck}</span>
                  <span style={{ width: 92 }}><span className={`tag ${r.state}`}>{r.state}</span></span>
                  <span className="small muted" style={{ width: 84 }}>{due(r.due, r.state)}</span>
                  <span className="small muted" style={{ width: 64 }}>{r.state === 'Learning' ? '' : interval(r.interval)}</span>
                  <span className="small muted" style={{ width: 52 }}>{r.lapses}{r.leech ? ' !' : ''}</span>
                </div>
              ))}
            </div>
            {rows.length === 0 && !problem && <p className="muted">No cards match.</p>}
            <div className="between">
              <span className="small faint">
                {total.toLocaleString()} {total === 1 ? 'card' : 'cards'}
                {sel.size ? `. ${sel.size} selected.` : rows.length ? '. Click to select, shift-click for a range, double-click to edit.' : ''}
              </span>
              {rows.length < total && <button className="btn quiet" onClick={() => load(rows.length)}>Show more</button>}
            </div>
            {sel.size > 0 && (
              <div className="notice stack gap-12" style={{ position: 'sticky', bottom: 16 }}>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  {one && <button className="btn secondary" onClick={() => nav(`/edit/${one.noteId}?card=${one.id}&back=${encodeURIComponent(`/browse?q=${encodeURIComponent(q)}`)}`)}>Edit</button>}
                  <button className="btn secondary" onClick={() => act('suspend')}>Suspend</button>
                  <button className="btn secondary" onClick={() => act('unsuspend')}>Unsuspend</button>
                  <button className="btn secondary" onClick={() => act('bury')}>Bury until tomorrow</button>
                  <button className="btn secondary" onClick={() => setMoving((m) => !m)}>Move</button>
                  <button className="btn secondary" onClick={() => act('forget')}>Start over as new</button>
                  <button className="btn secondary danger" onClick={() => setConfirming(true)}>Delete</button>
                  <button className="btn quiet" onClick={() => setSel(new Set())}>Clear</button>
                </div>
                {moving && (
                  <select className="input" style={{ fontSize: 15 }} defaultValue="" onChange={(e) => e.target.value && act('move', Number(e.target.value))} aria-label="Move to deck">
                    <option value="" disabled>Move to…</option>
                    {deckOptions(decks.data?.decks ?? []).map((d) => (
                      <option key={d.id} value={d.id}>{d.label}</option>
                    ))}
                  </select>
                )}
                {confirming && (
                  <div className="row">
                    <span>Delete {sel.size} {sel.size === 1 ? 'card' : 'cards'} for good?</span>
                    <button className="btn secondary danger" onClick={() => act('delete')}>Delete</button>
                    <button className="btn quiet" onClick={() => setConfirming(false)}>Keep</button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </Layout>
  )
}
