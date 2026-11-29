import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api.ts'
import { Layout, Problem } from '../components/Layout.tsx'
import { deckOptions, useKeys, useLoad } from '../hooks.ts'

const TYPES: [string, string][] = [
  ['basic', 'Basic'],
  ['cloze', 'Cloze'],
  ['case', 'Case'],
  ['typein', 'Type the answer'],
]

export function Add() {
  const noteId = Number(useParams().noteId) || null
  const [params] = useSearchParams()
  const nav = useNavigate()
  const cardId = Number(params.get('card')) || null
  const back = params.get('back')
  const decks = useLoad(api.decks, [])
  const [type, setType] = useState('basic')
  const [deckId, setDeckId] = useState<number | null>(Number(params.get('deck')) || Number(localStorage.getItem('lastDeck')) || null)
  const [fields, setFields] = useState<Record<string, string>>({})
  const [source, setSource] = useState('')
  const [tags, setTags] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const first = useRef<HTMLTextAreaElement>(null)
  const imported = type === 'anki'

  useEffect(() => {
    if (!noteId) return
    api.note(noteId).then(
      (n) => {
        setType(n.type)
        setDeckId(n.deckId)
        setSource(n.source)
        setTags(n.tags)
        if (n.type === 'anki') {
          const c = n.cards.find((x) => x.id === cardId) ?? n.cards[0]
          setFields({ Front: c?.front ?? '', Back: c?.back ?? '', _card: String(c?.id ?? '') })
        } else setFields(n.fields)
      },
      (e: Error) => setProblem(e.message),
    )
  }, [noteId, cardId])

  useEffect(() => {
    if (!deckId && decks.data?.decks.length) setDeckId(decks.data.decks[0].id)
  }, [decks.data, deckId])

  const set = (k: string, v: string) => {
    setFields((f) => ({ ...f, [k]: v }))
    setMsg(null)
  }

  const hide = () => {
    const el = first.current
    if (!el) return
    const text = fields.Text ?? ''
    const used = [...text.matchAll(/\{\{c(\d+)::/g)].map((m) => Number(m[1]))
    const n = (used.length ? Math.max(...used) : 0) + 1
    const [a, b] = [el.selectionStart, el.selectionEnd]
    if (a === b) return setProblem('Select the words to hide first.')
    set('Text', `${text.slice(0, a)}{{c${n}::${text.slice(a, b)}}}${text.slice(b)}`)
    setProblem(null)
  }

  const save = async () => {
    setProblem(null)
    try {
      if (!deckId) throw new Error('Create a deck first.')
      if (noteId) {
        if (imported) await api.updateCard(Number(fields._card), fields.Front ?? '', fields.Back ?? '')
        await api.updateNote(noteId, imported ? { source, tags, deckId } : { fields, source, tags, deckId })
        nav(back ?? '/browse')
        return
      }
      const res = await api.createNote({ type, deckId, fields, source, tags })
      localStorage.setItem('lastDeck', String(deckId))
      setFields({})
      setMsg(res.cardIds.length === 1 ? 'Added.' : `Added ${res.cardIds.length} cards.`)
      first.current?.focus()
    } catch (e) {
      setProblem((e as Error).message)
    }
  }

  useKeys(
    (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        save()
      } else if (type === 'cloze' && e.key.toLowerCase() === 'c' && e.metaKey && e.shiftKey) {
        e.preventDefault()
        hide()
      }
    },
    [type, deckId, fields, source, tags, noteId],
  )

  const area = (k: string, label: string, ref?: React.RefObject<HTMLTextAreaElement | null>, hint?: string) => (
    <label className="field">
      <span>{label}</span>
      <textarea ref={ref} className="input" value={fields[k] ?? ''} onChange={(e) => set(k, e.target.value)} placeholder={hint} />
    </label>
  )

  return (
    <Layout width="w-720">
      <div className="stack" style={{ gap: 22 }}>
        <h1>{noteId ? 'Edit card' : 'Add a card'}</h1>
        {!noteId && (
          <div className="row gap-16">
            <span className="small strong muted" style={{ width: 48 }}>Type</span>
            <div className="seg">
              {TYPES.map(([v, label]) => (
                <button key={v} className={type === v ? 'on' : ''} onClick={() => { setType(v); setMsg(null) }}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="row gap-16">
          <span className="small strong muted" style={{ width: 48 }}>Deck</span>
          <select className="input" style={{ width: 'auto', fontSize: 15, padding: '7px 12px' }} value={deckId ?? ''} onChange={(e) => setDeckId(Number(e.target.value))} aria-label="Deck">
            {deckOptions(decks.data?.decks ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
        {decks.data && !decks.data.decks.length && <p className="muted">There are no decks yet. Create one under Decks first.</p>}
        {type === 'cloze' ? (
          <>
            {area('Text', 'Text', first, 'Advertising is {{c1::salesmanship}}.')}
            <div className="row">
              <button className="btn secondary" onClick={hide}>Hide selection</button>
              <span className="key">⌘ ⇧ C</span>
            </div>
            {area('Extra', 'Shown with the answer (optional)')}
          </>
        ) : (
          <>
            {type === 'image' && fields.Image && <img className="card-img" src={`/media/${fields.Image}`} alt="" />}
            {area('Front', imported ? 'Front (HTML from Anki)' : type === 'case' ? 'The case' : 'Front', first)}
            {area('Back', imported ? 'Back (HTML from Anki)' : type === 'case' ? 'What a good answer contains' : 'Back')}
          </>
        )}
        <div className="row gap-16" style={{ alignItems: 'flex-start' }}>
          <label className="field grow">
            <span>Source</span>
            <input className="input" value={source} onChange={(e) => setSource(e.target.value)} placeholder="Book and chapter" />
          </label>
          <label className="field grow">
            <span>Tags</span>
            <input className="input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Separated by spaces" />
          </label>
        </div>
        <div className="row">
          <button className="btn primary" onClick={save}>{noteId ? 'Save' : 'Add'}</button>
          <button className="btn quiet" onClick={() => nav(back ?? (noteId ? '/browse' : '/decks'))}>{noteId ? 'Cancel' : 'Close'}</button>
          <span className="key">⌘ Enter</span>
          {msg && <span className="small faint">{msg}</span>}
        </div>
        <Problem message={problem} />
      </div>
    </Layout>
  )
}
