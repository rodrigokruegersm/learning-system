import { useEffect, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, type Options } from '../api.ts'
import { Layout, Problem } from '../components/Layout.tsx'
import { useLoad } from '../hooks.ts'

function Row({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <label className="between" style={{ padding: '7px 0', borderBottom: '1px solid var(--line)' }}>
      <span className="stack">
        <span>{label}</span>
        {note && <span className="small faint">{note}</span>}
      </span>
      {children}
    </label>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="stack">
      <h2 style={{ paddingBottom: 10, borderBottom: '1px solid var(--line)' }}>{title}</h2>
      {children}
    </section>
  )
}

export function DeckOptions() {
  const id = Number(useParams().id)
  const { data, error } = useLoad(() => api.deck(id), [id])
  const [o, setO] = useState<Options | null>(null)
  const [retention, setRetention] = useState('')
  const [state, setState] = useState<{ saved?: boolean; problem?: string }>({})

  useEffect(() => {
    if (data) {
      setO(data.options)
      setRetention(String(Math.round(data.options.desiredRetention * 100)))
    }
  }, [data])

  if (error) return <Layout width="w-1040"><Problem message={error} /></Layout>
  if (!data || !o) return <Layout width="w-1040">{null}</Layout>

  const set = <K extends keyof Options>(k: K, v: Options[K]) => {
    setO({ ...o, [k]: v })
    setState({})
  }
  const num = (k: 'newPerDay' | 'maxReviewsPerDay' | 'maximumInterval' | 'leechThreshold') => (
    <input className="input narrow" inputMode="numeric" value={String(o[k])} onChange={(e) => set(k, (Number(e.target.value.replace(/\D/g, '')) || 0) as never)} />
  )
  const save = async () => {
    try {
      const res = await api.updateDeck(id, { options: { ...o, desiredRetention: Number(retention) / 100 } })
      setO(res.options)
      setState({ saved: true })
    } catch (e) {
      setState({ problem: (e as Error).message })
    }
  }

  return (
    <Layout width="w-1040">
      <div className="between">
        <div className="stack gap-4">
          <h1>Options</h1>
          <p className="muted">
            <Link to={`/decks/${id}`}>{data.deck.fullName}</Link>
            {data.optionsOwner ? `. Shared with ${data.optionsOwner.name} and its sub-decks.` : data.deck.subDecks ? ` and its ${data.deck.subDecks} ${data.deck.subDecks === 1 ? 'sub-deck' : 'sub-decks'}.` : ''}
          </p>
        </div>
        <div className="row">
          {state.saved && <span className="small faint">Saved.</span>}
          <button className="btn primary" onClick={save}>Save</button>
        </div>
      </div>
      <Problem message={state.problem ?? null} />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '28px 72px', alignItems: 'start' }}>
        <div className="stack gap-24">
          <Section title="Daily limits">
            <Row label="New cards a day">{num('newPerDay')}</Row>
            <Row label="Maximum reviews a day">{num('maxReviewsPerDay')}</Row>
          </Section>
          <Section title="New cards">
            <Row label="Learning steps" note="For example 1m 10m. A card passes each step before it becomes a review.">
              <input className="input narrow" value={o.learningSteps} onChange={(e) => set('learningSteps', e.target.value)} />
            </Row>
            <Row label="Order">
              <select className="input narrow" value={o.newOrder} onChange={(e) => set('newOrder', e.target.value as Options['newOrder'])}>
                <option value="oldest">Oldest first</option>
                <option value="random">Random</option>
              </select>
            </Row>
          </Section>
          <Section title="Lapses">
            <Row label="Relearning steps" note="What a forgotten card goes through again.">
              <input className="input narrow" value={o.relearningSteps} onChange={(e) => set('relearningSteps', e.target.value)} />
            </Row>
            <Row label="Leech threshold" note="Lapses before a card counts as a leech.">{num('leechThreshold')}</Row>
            <Row label="Leech action">
              <select className="input narrow" value={o.leechAction} onChange={(e) => set('leechAction', e.target.value as Options['leechAction'])}>
                <option value="suspend">Suspend</option>
                <option value="tag">Tag only</option>
              </select>
            </Row>
          </Section>
        </div>
        <div className="stack gap-24">
          <Section title="Memory">
            <Row label="Scheduler" note="Works out each interval from your own answers.">
              <span className="muted">FSRS</span>
            </Row>
            <Row label="Desired retention, %" note="Higher means more reviews. Lower means more forgetting.">
              <input className="input narrow" inputMode="numeric" value={retention} onChange={(e) => { setRetention(e.target.value.replace(/\D/g, '')); setState({}) }} />
            </Row>
          </Section>
          <Section title="Burying">
            <Row label="Bury related new cards until tomorrow">
              <input type="checkbox" checked={o.buryNewSiblings} onChange={(e) => set('buryNewSiblings', e.target.checked)} />
            </Row>
            <Row label="Bury related reviews until tomorrow">
              <input type="checkbox" checked={o.buryReviewSiblings} onChange={(e) => set('buryReviewSiblings', e.target.checked)} />
            </Row>
          </Section>
          <Section title="Advanced">
            <Row label="Maximum interval, days">{num('maximumInterval')}</Row>
          </Section>
        </div>
      </div>
    </Layout>
  )
}
