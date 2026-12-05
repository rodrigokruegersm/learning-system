import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api, type AiWhat, type Color, type Mark, type Stroke } from '../api.ts'
import { Dock, type Setup, type Tool } from '../components/Dock.tsx'
import { Layout, Problem } from '../components/Layout.tsx'
import { Composer, type Cite } from '../components/Composer.tsx'
import { MarkPopover, type Picked } from '../components/MarkPopover.tsx'
import { Remember, type Passage } from '../components/Recall.tsx'
import { useKeys, useLoad } from '../hooks.ts'
import { Ink, PAGE, strokePath } from '../ink.tsx'
import { isHeading, paragraphs, type Para } from '../paragraphs.ts'

export function Reader() {
  const { id, ord } = useParams()
  return <ReaderPage key={`${id}:${ord}`} bookId={Number(id)} ord={Number(ord)} />
}

function ReaderPage({ bookId, ord }: { bookId: number; ord: number }) {
  const [params] = useSearchParams()
  const back = params.get('back')
  const { data, error } = useLoad(() => api.section(bookId, ord), [bookId, ord])
  const [readLogged, setReadLogged] = useState<string | null>(null)
  const [loggingRead, setLoggingRead] = useState(false)
  const q = back ? `?back=${encodeURIComponent(back)}` : ''

  // Automatically log reading a passage after 20s in a section (once per section per day).
  useEffect(() => {
    if (!data) return
    const timer = window.setTimeout(() => {
      api
        .logActivity({
          kind: 'passage',
          xp: 15,
          label: `Read ${data.title}`,
          refId: bookId * 10_000 + ord,
          oncePerRefPerDay: true,
        })
        .then((res) => {
          if (res.logged) setReadLogged(`🔥 Passage logged · +${res.xp} XP · ${res.progress.streak}-day streak`)
        })
        .catch(() => undefined)
    }, 20_000)
    return () => window.clearTimeout(timer)
  }, [data, bookId, ord])

  const markPassageRead = async () => {
    if (!data || loggingRead) return
    setLoggingRead(true)
    try {
      const res = await api.logActivity({
        kind: 'passage',
        xp: 15,
        label: `Read ${data.title}`,
        refId: bookId * 10_000 + ord,
      })
      setReadLogged(`🔥 Passage logged · +${res.xp} XP · ${res.progress.streak}-day streak`)
    } finally {
      setLoggingRead(false)
    }
  }

  return (
    <Layout width="w-1040">
      <Problem message={error} />
      {data && (
        <>
          <div className="between" style={{ alignItems: 'flex-end' }}>
            <div className="stack gap-4">
              <span className="label">
                <Link to={back ?? `/library/${bookId}`}>{back ? 'Back to your session' : data.book.title}</Link>
              </span>
              <h2>{data.title}</h2>
            </div>
            {readLogged && <span className="hud-pill streak">{readLogged}</span>}
          </div>
          <Page bookId={bookId} ord={ord} text={data.text} jump={Number(params.get('mark')) || null} at={params.has('at') ? Number(params.get('at')) : null} />
          <div className="row gap-12" style={{ paddingTop: 8, flexWrap: 'wrap' }}>
            <Link className="btn primary" to={`/library/${bookId}/finish/${ord}`}>Finish this chapter</Link>
            <button className="btn secondary" onClick={markPassageRead} disabled={loggingRead}>
              {readLogged ? '✓ Passage logged' : 'Mark passage read (+15 XP)'}
            </button>
            <span className="small faint">Shut the book, explain it, choose what to keep.</span>
          </div>
          <div className="between" style={{ paddingBottom: 88 }}>
            {ord > 0 ? <Link className="btn quiet" to={`/library/${bookId}/read/${ord - 1}${q}`}>Previous</Link> : <span />}
            {ord < data.last ? <Link className="btn secondary" to={`/library/${bookId}/read/${ord + 1}${q}`}>Next</Link> : <span />}
          </div>
        </>
      )}
    </Layout>
  )
}

// ---- text ----

/** A paragraph cut at the edges of its highlights. Where two overlap, the later one shows. */
const Text = memo(function Text({ p, marks, heading, index }: { p: Para; marks: Mark[]; heading: boolean; index: number }) {
  const end = p.start + p.text.length
  const cuts = [...new Set([p.start, end, ...marks.flatMap((m) => [m.start, m.end])])].filter((c) => c >= p.start && c <= end).sort((a, b) => a - b)
  return (
    <p className={heading ? 'reader-h' : undefined} data-i={index} data-start={p.start}>
      {cuts.slice(0, -1).map((a, i) => {
        const s = p.text.slice(a - p.start, cuts[i + 1] - p.start)
        const on = marks.filter((m) => m.start <= a && m.end >= cuts[i + 1])
        const top = on[on.length - 1]
        return top ? (
          <mark key={a} className={`m-${top.color} ${top.status === 'working' ? 'busy' : ''}`} data-m={on.map((m) => m.id).join(' ')} data-top={top.id}>{s}</mark>
        ) : s
      })}
    </p>
  )
}, (a, b) => a.p === b.p && a.heading === b.heading && a.marks.length === b.marks.length && a.marks.every((m, i) => m === b.marks[i]))

function pointToOffset(node: Node, off: number): number | null {
  const el = (node instanceof Element ? node : node.parentElement)?.closest('p[data-i]')
  if (!el) return null
  const r = document.createRange()
  r.setStart(el, 0)
  r.setEnd(node, off)
  return Number((el as HTMLElement).dataset.start) + r.toString().length
}

// ---- tools ----

const DEFAULTS: Record<string, Setup> = { highlighter: { color: 'yellow', size: 4 }, pen: { color: 'ink', size: 2 }, pencil: { color: 'blue', size: 4 } }
function useTools() {
  const [tool, setTool] = useState<Tool>('read')
  const [setup, set] = useState<Record<string, Setup>>(() => {
    try {
      return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('pens') ?? '{}') }
    } catch {
      return DEFAULTS
    }
  })
  const setSetup = (t: Tool, s: Setup) => set((o) => {
    const n = { ...o, [t]: s }
    localStorage.setItem('pens', JSON.stringify(n))
    return n
  })
  return { tool, setTool, setup, setSetup }
}

function useWide() {
  const q = '(min-width: 1080px)'
  const [wide, setWide] = useState(() => matchMedia(q).matches)
  useEffect(() => {
    const m = matchMedia(q)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

type Step = { kind: 'add' | 'del'; ref: { mark: Mark } }
let temp = -1

function Page({ bookId, ord, text, jump, at: from }: { bookId: number; ord: number; text: string; jump: number | null; at: number | null }) {
  const [marks, setMarks] = useState<Mark[]>([])
  const [loaded, setLoaded] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [cite, setCite] = useState<Cite | null>(null)
  const [view, setView] = useState<Mark | null>(null)
  const [recall, setRecall] = useState<Passage | null>(null)
  const [pictures, setPictures] = useState(false)
  const [done, setDone] = useState<Step[]>([])
  const [undone, setUndone] = useState<Step[]>([])
  const { tool, setTool, setup, setSetup } = useTools()
  const wide = useWide()
  const sheet = useRef<HTMLDivElement>(null)
  const live = useRef<SVGPathElement>(null)
  const paras = useMemo(() => paragraphs(text), [text])
  const marksRef = useRef(marks)
  marksRef.current = marks

  // Changes reach the server one after another, so undoing a stroke never overtakes saving it.
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const queue = useCallback((fn: () => Promise<unknown>) => {
    chain.current = chain.current.then(fn).then(() => setProblem(null), (e: Error) => setProblem(e.message))
    return chain.current
  }, [])
  const pull = useCallback(async () => {
    const r = await api.marks(bookId, ord)
    setMarks((old) => {
      // Keep the same object for a mark that did not change, so its paragraph is not drawn again.
      const same = new Map(old.map((m) => [m.id, m]))
      return [...r.marks.map((m) => (same.has(m.id) && JSON.stringify(same.get(m.id)) === JSON.stringify(m) ? same.get(m.id)! : m)), ...old.filter((m) => m.id < 0)]
    })
    setLoaded(true)
  }, [bookId, ord])
  useEffect(() => {
    queue(pull)
    api.tutor().then((t) => setPictures(t.pictures), () => undefined)
  }, [pull, queue])
  const working = marks.some((m) => m.status === 'working')
  useEffect(() => {
    if (!working) return
    const t = setInterval(() => queue(pull), 2000)
    return () => clearInterval(t)
  }, [working, pull, queue])

  // ---- adding and removing, with undo ----
  const save = (m: Mark) => (m.kind === 'ink' ? api.addInk({ bookId, ord, anchor: m.anchor, stroke: m.stroke! }) : api.addHighlight({ bookId, ord, start: m.start, end: m.end, color: m.color === 'ai' ? 'yellow' : m.color, body: m.body }))
  /** Every step about one mark shares its `ref`, so they all learn its number when it is saved again. */
  const put = ({ ref }: Step) => {
    const t = { ...ref.mark, id: temp-- }
    ref.mark = t
    setMarks((ms) => [...ms, t])
    queue(async () => {
      try {
        const real = await save(t)
        ref.mark = real
        setMarks((ms) => ms.map((x) => (x.id === t.id ? real : x)))
      } catch (e) {
        setMarks((ms) => ms.filter((x) => x.id !== t.id))
        throw e
      }
    })
  }
  const drop = ({ ref }: Step) => {
    const now = ref.mark.id
    setMarks((ms) => ms.filter((x) => x.id !== now))
    queue(async () => {
      const { id } = ref.mark
      setMarks((ms) => ms.filter((x) => x.id !== id))
      if (id > 0) await api.deleteMark(id)
    })
  }
  const log = (s: Step) => { setDone((d) => [...d, s]); setUndone([]) }
  const add = (m: Pick<Mark, 'kind'> & Partial<Mark>) => {
    const step: Step = { kind: 'add', ref: { mark: { id: 0, bookId, ord, start: 0, end: 0, quote: '', color: 'yellow', body: '', title: '', by: 'me', what: '', ask: '', replyTo: null, status: 'ready', error: '', hasImage: false, anchor: '', stroke: null, at: Date.now(), cards: 0, ...m } } }
    refs.current.push(step.ref)
    put(step)
    log(step)
  }
  const refs = useRef<Step['ref'][]>([])
  const remove = (m: Mark) => {
    let ref = refs.current.find((r) => r.mark.id === m.id)
    if (!ref) refs.current.push((ref = { mark: m }))
    const step: Step = { kind: 'del', ref }
    drop(step)
    log(step)
  }
  const undo = () => {
    const s = done[done.length - 1]
    if (!s) return
    setDone((d) => d.slice(0, -1))
    setUndone((u) => [...u, s])
    setPicked(null)
    if (s.kind === 'add') drop(s)
    else put(s)
  }
  const redo = () => {
    const s = undone[undone.length - 1]
    if (!s) return
    setUndone((u) => u.slice(0, -1))
    setDone((d) => [...d, s])
    if (s.kind === 'add') put(s)
    else drop(s)
  }

  // ---- geometry ----
  const box = () => sheet.current!.getBoundingClientRect()
  const scale = () => box().width / PAGE
  const place = (r: DOMRect) => {
    const b = box()
    const k = b.width / PAGE
    return { x: (r.left + r.width / 2 - b.left) / k, top: (r.top - b.top) / k, bottom: (r.bottom - b.top) / k }
  }
  const anchors = () => [...sheet.current!.querySelectorAll<HTMLElement>('[data-anchor]')].map((el) => ({ anchor: el.dataset.anchor!, r: el.getBoundingClientRect() }))
  const nearest = (y: number) => anchors().reduce((a, b) => {
    const d = (o: typeof a) => (y < o.r.top ? o.r.top - y : y > o.r.bottom ? y - o.r.bottom : 0)
    return d(b) < d(a) ? b : a
  })

  // ---- selecting text ----
  const selection = () => {
    const s = getSelection()
    if (!s || s.isCollapsed || !s.rangeCount || !sheet.current?.contains(s.anchorNode)) return null
    const r = s.getRangeAt(0)
    const a = pointToOffset(r.startContainer, r.startOffset)
    // Dragging past the end of a paragraph can leave the selection ending outside any text.
    const b = pointToOffset(r.endContainer, r.endOffset) ?? (a === null ? null : a + r.toString().length)
    if (a === null || b === null) return null
    let start = a
    let end = b
    while (end > start && /\s/.test(text[end - 1])) end--
    while (start < end && /\s/.test(text[start])) start++
    // Whole words: an edge inside one moves out to its end.
    const word = /[\p{L}\p{N}’']/u
    if (end > start) {
      while (start > 0 && word.test(text[start]) && word.test(text[start - 1])) start--
      while (end < text.length && word.test(text[end - 1]) && word.test(text[end])) end++
    }
    return end > start ? { start, end, quote: text.slice(start, end), r } : null
  }
  const onUp = (e: PointerEvent) => {
    if (drawing.current) return finish()
    if ((e.target as Element | null)?.closest?.('.dock-wrap, dialog, .note, .pop')) return
    if (tool !== 'read' && tool !== 'highlighter') return
    const target = e.target as HTMLElement
    setTimeout(() => {
      const s = selection()
      if (s && tool === 'highlighter') {
        add({ kind: 'highlight', start: s.start, end: s.end, quote: s.quote, color: setup.highlighter.color })
        getSelection()?.removeAllRanges()
      } else if (s) setPicked({ start: s.start, end: s.end, quote: s.quote, mark: null, ...place(s.r.getBoundingClientRect()) })
      else {
        const top = target.closest?.('mark[data-top]') as HTMLElement | null
        const m = top && marksRef.current.find((x) => x.id === Number(top.dataset.top))
        if (m && m.kind === 'visual' && m.status === 'ready') return setView(m)
        setPicked(m && m.id > 0 && m.status !== 'working' ? { start: m.start, end: m.end, quote: m.quote, mark: m, ...place(top!.getBoundingClientRect()) } : null)
      }
    })
  }
  const openMark = (m: Mark) => {
    const el = sheet.current?.querySelector(`mark[data-m~="${m.id}"]`)
    if (el) setPicked({ start: m.start, end: m.end, quote: m.quote, mark: m, ...place(el.getBoundingClientRect()) })
  }
  // A selection is often let go of outside the text, so the whole window is listened to.
  const up = useRef(onUp)
  up.current = onUp
  useEffect(() => {
    const on = (e: PointerEvent) => up.current(e)
    window.addEventListener('pointerup', on)
    return () => window.removeEventListener('pointerup', on)
  }, [])
  const shut = () => { setPicked(null); getSelection()?.removeAllRanges() }

  // ---- drawing ----
  const drawing = useRef<{ anchor: string; left: number; top: number; stroke: Stroke } | null>(null)
  const begin = (e: React.PointerEvent, kind: Stroke['tool']) => {
    if (e.button !== 0) return
    e.preventDefault()
    const at = nearest(e.clientY)
    const s = setup[kind === 'marker' ? 'highlighter' : kind]
    drawing.current = { anchor: at.anchor, left: at.r.left, top: at.r.top, stroke: { tool: kind, color: s.color, size: s.size, points: [] } }
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    move(e)
  }
  const move = (e: React.PointerEvent) => {
    const d = drawing.current
    if (!d) return
    const k = scale()
    const evs = e.nativeEvent.getCoalescedEvents?.() ?? []
    for (const p of evs.length ? evs : [e.nativeEvent]) d.stroke.points.push([Math.round(((p.clientX - d.left) / k) * 10) / 10, Math.round(((p.clientY - d.top) / k) * 10) / 10, Math.round((p.pressure || 0.5) * 100) / 100])
    const b = box()
    live.current?.setAttribute('d', strokePath(d.stroke))
    live.current?.setAttribute('class', `ink-${d.stroke.color} ${d.stroke.tool}`)
    live.current?.setAttribute('transform', `translate(${(d.left - b.left) / k} ${(d.top - b.top) / k})`)
  }
  const finish = () => {
    const d = drawing.current
    drawing.current = null
    live.current?.setAttribute('d', '')
    if (d?.stroke.points.length) add({ kind: 'ink', anchor: d.anchor, color: d.stroke.color, stroke: d.stroke })
  }
  const erasing = useRef<Set<number> | null>(null)
  const erase = (e: React.PointerEvent) => {
    const gone = erasing.current
    if (!gone) return
    const k = scale()
    const at = new Map(anchors().map((a) => [a.anchor, a.r]))
    for (const m of marksRef.current) {
      if (m.kind !== 'ink' || gone.has(m.id)) continue
      const r = at.get(m.anchor)
      if (!r || !m.stroke) continue
      const x = (e.clientX - r.left) / k
      const y = (e.clientY - r.top) / k
      const reach = 8 + (m.stroke.tool === 'marker' ? m.stroke.size * 2.5 : m.stroke.size)
      if (m.stroke.points.some(([px, py], i, all) => near(x, y, px, py, all[i + 1]) <= reach)) { gone.add(m.id); remove(m) }
    }
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      const id = Number((el as HTMLElement).dataset?.top)
      const m = id ? marksRef.current.find((x) => x.id === id) : undefined
      // A highlight carrying a note is removed on purpose, from its own menu.
      if (m && m.kind === 'highlight' && m.by === 'me' && !m.body && !gone.has(m.id)) { gone.add(m.id); remove(m) }
    }
  }

  // ---- AI ----
  const ask = (what: AiWhat, words: string) => {
    const c = cite!
    setCite(null)
    queue(async () => {
      await api.askAi({ bookId, ord, what, ask: words, start: c.start, end: c.end, replyTo: c.replyTo })
      await pull()
    })
  }

  useKeys((e, typing) => {
    if (document.querySelector('dialog[open]')) return
    if (e.key === 'Escape') { shut(); setCite(null); setTool('read'); return }
    if (typing) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
    } else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
      const t = ({ v: 'read', h: 'highlighter', p: 'pen', n: 'pencil', e: 'eraser' } as Record<string, Tool>)[e.key.toLowerCase()]
      if (t) { setTool(t); shut() }
    }
  }, [done, undone, tool])

  // ---- what goes where ----
  const layout = useMemo(() => {
    const lights: Mark[][] = paras.map(() => [])
    const ink = new Map<string, Stroke[]>()
    for (const m of marks) {
      if (m.kind === 'ink' && m.stroke) ink.set(m.anchor, [...(ink.get(m.anchor) ?? []), m.stroke])
      // A passage with an image only carries a fine dotted line. The image itself stays out of the text.
      else if (m.kind !== 'ink') paras.forEach((p, i) => { if (m.start < p.start + p.text.length && m.end > p.start) lights[i].push(m) })
    }
    return { lights, ink }
  }, [marks, paras])
  const notes = useMemo(() => marks.filter((m) => m.id > 0 && (m.kind === 'visual' || (m.kind === 'highlight' && (m.body || m.cards > 0 || m.status !== 'ready')))).sort((a, b) => a.start - b.start), [marks])
  const lastPara = (m: Mark) => paras.findIndex((p) => m.end <= p.start + p.text.length)

  // Margin notes stand level with their passage and make room for each other.
  const margin = useRef<HTMLDivElement>(null)
  const settle = useCallback(() => {
    if (!wide || !sheet.current || !margin.current) return
    const b = sheet.current.getBoundingClientRect()
    let floor = 0
    for (const el of margin.current.children as Iterable<HTMLElement> & HTMLCollection) {
      const h = sheet.current.querySelector(`mark[data-m~="${(el as HTMLElement).dataset.note}"]`)
      const y = Math.max(floor, h ? h.getBoundingClientRect().top - b.top : floor)
      ;(el as HTMLElement).style.top = `${y}px`
      floor = y + (el as HTMLElement).offsetHeight + 12
    }
  }, [wide])
  useLayoutEffect(settle)
  useEffect(() => {
    const o = new ResizeObserver(settle)
    if (sheet.current) o.observe(sheet.current)
    document.fonts?.ready.then(settle)
    return () => o.disconnect()
  }, [settle])

  // Arriving from the Saved tab: go to the mark and point at it once.
  useEffect(() => {
    if (!loaded || !jump) return
    const m = marksRef.current.find((x) => x.id === jump)
    const el = m && sheet.current?.querySelector(m.kind === 'ink' ? `[data-anchor="${m.anchor}"]` : `mark[data-m~="${m.id}"]`)
    if (!el) return
    el.scrollIntoView({ block: 'center' })
    el.classList.add('flash')
    const t = setTimeout(() => el.classList.remove('flash'), 2400)
    return () => clearTimeout(t)
  }, [loaded, jump])

  // Arriving from a review card: go to the words it came from.
  useEffect(() => {
    if (from === null) return
    const i = paras.findIndex((p) => p.start + p.text.length > from)
    const el = sheet.current?.querySelector(`[data-anchor="p:${i}"]`)
    if (!el) return
    el.scrollIntoView({ block: 'center' })
    el.classList.add('flash')
    const t = setTimeout(() => el.classList.remove('flash'), 2400)
    return () => clearTimeout(t)
  }, [from, paras])

  const removed = (m: Mark) => queue(async () => { await api.deleteMark(m.id); await pull() })
  const aside = (m: Mark) => <Aside key={m.id} m={m} open={() => (m.kind === 'visual' ? setView(m) : openMark(m))} onRetry={() => queue(async () => { await api.retryMark(m.id); await pull() })} onRemove={() => removed(m)} onSize={settle} />
  const inks = tool === 'pen' || tool === 'pencil' || tool === 'eraser'

  return (
    <>
      <Problem message={problem} />
      <div
        className={`sheet-wrap ${wide ? 'wide' : ''} tool-${tool}`}
        onPointerDown={(e) => {
          // On text the highlighter marks the words. Anywhere else it draws.
          if (tool === 'highlighter' && !(e.target as HTMLElement).closest('p[data-i], button, .pop, .note')) begin(e, 'marker')
        }}
        onPointerMove={move}
        onPointerCancel={finish}
      >
        <div
          ref={sheet}
          className="sheet"
        >
          {paras.map((p, i) => (
            <div key={p.start} className="stack">
              <div className="block" data-anchor={`p:${i}`}>
                <Text p={p} index={i} marks={layout.lights[i]} heading={isHeading(paras, i)} />
                <Ink strokes={layout.ink.get(`p:${i}`) ?? NONE} />
              </div>
              {!wide && notes.filter((m) => lastPara(m) === i).map(aside)}
            </div>
          ))}
          <svg className="ink-layer" aria-hidden><path ref={live} /></svg>
          {inks && (
            <div
              className={`capture ${tool}`}
              onPointerDown={(e) => {
                e.stopPropagation()
                setPicked(null)
                if (tool !== 'eraser') return begin(e, tool === 'pencil' ? 'pencil' : 'pen')
                e.currentTarget.setPointerCapture(e.pointerId)
                erasing.current = new Set()
                erase(e)
              }}
              onPointerMove={(e) => { e.stopPropagation(); if (tool === 'eraser') erase(e); else move(e) }}
              onPointerUp={(e) => { e.stopPropagation(); if (tool === 'eraser') erasing.current = null; else finish() }}
              onPointerCancel={() => { erasing.current = null; finish() }}
            />
          )}
          {picked && (
            <MarkPopover
              key={`${picked.start}:${picked.end}:${picked.mark?.id}`}
              at={picked}
              close={shut}
              onColor={(c: Color) => {
                const m = picked.mark
                if (m) queue(async () => { await api.updateMark(m.id, { color: c }); await pull() })
                else add({ kind: 'highlight', start: picked.start, end: picked.end, quote: picked.quote, color: c })
                shut()
              }}
              onNote={(body) => {
                const m = picked.mark
                if (m) queue(async () => { await api.updateMark(m.id, { body }); await pull() })
                else if (body.trim()) add({ kind: 'highlight', start: picked.start, end: picked.end, quote: picked.quote, color: 'yellow', body: body.trim() })
                shut()
              }}
              onAsk={(what) => { const m = picked.mark?.by === 'ai' ? picked.mark : null; setCite({ start: picked.start, end: picked.end, quote: picked.quote, what, ...(m ? { replyTo: m.id, earlier: m.ask || m.body } : {}) }); shut() }}
              onRemember={() => { setRecall({ bookId, ord, start: picked.start, end: picked.end, quote: picked.quote }); shut() }}
              onRemove={() => { if (picked.mark?.by === 'ai') removed(picked.mark); else if (picked.mark) remove(picked.mark); shut() }}
            />
          )}
        </div>
        {wide && <div className="margin" ref={margin}>{notes.map(aside)}</div>}
      </div>

      {recall && <Remember at={recall} pictures={pictures} close={() => setRecall(null)} changed={() => queue(pull)} />}
      {view && <Viewer m={view} onRemember={() => { setRecall({ bookId, ord, start: view.start, end: view.end, quote: view.quote }); setView(null) }} close={() => setView(null)} onRemove={() => { removed(view); setView(null) }} onAsk={() => { setCite({ start: view.start, end: view.end, quote: view.quote, what: view.what as AiWhat, replyTo: view.id, earlier: view.title }); setView(null) }} />}
      <div className="dock-wrap">
        {cite && <Composer key={`${cite.start}:${cite.replyTo}:${cite.what}`} cite={cite} pictures={pictures} onSend={ask} close={() => setCite(null)} />}
        <Dock tool={tool} setTool={(t) => { setTool(t); shut() }} setup={setup} setSetup={setSetup} undo={undo} redo={redo} canUndo={done.length > 0} canRedo={undone.length > 0} />
      </div>
    </>
  )
}

const NONE: Stroke[] = []

/** Distance from a point to the piece of stroke between two of its points. */
function near(x: number, y: number, ax: number, ay: number, b?: [number, number, number]) {
  if (!b) return Math.hypot(x - ax, y - ay)
  const dx = b[0] - ax
  const dy = b[1] - ay
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(x - ax - t * dx, y - ay - t * dy)
}

/** What is kept beside a passage: the reader's note, an answer, or a thumbnail that opens. */
function Aside({ m, open, onRetry, onRemove, onSize }: { m: Mark; open: () => void; onRetry: () => void; onRemove: () => void; onSize: () => void }) {
  const kind = m.what === 'picture' ? 'image' : m.what === 'diagram' ? 'diagram' : 'answer'
  return (
    <div className={`note n-${m.color}`} data-note={m.id}>
      {m.ask && <span className="faint asked">{m.ask}</span>}
      {m.status === 'working' && <span className="faint">{{ image: 'Making the image. About a minute.', diagram: 'Drawing the diagram. About a minute.', answer: 'Reading the passage…' }[kind]}</span>}
      {m.status === 'failed' && (
        <>
          <span className="error">{m.error}</span>
          <span className="row gap-8"><button className="link" onClick={onRetry}>Try again</button><button className="link" onClick={onRemove}>Remove</button></span>
        </>
      )}
      {m.status === 'ready' && m.kind === 'visual' && (
        <button className="thumb" onClick={open} aria-label={`Open ${kind}: ${m.title}`}>
          <img src={`/api/marks/${m.id}/image`} alt={m.body} onLoad={onSize} draggable={false} />
          <span>{m.title}</span>
        </button>
      )}
      {m.status === 'ready' && m.kind === 'highlight' && m.body && <button className="note-body" onClick={open}>{m.by === 'ai' && <span className="label">AI</span>}{m.body}</button>}
      {m.cards > 0 && <span className="faint small">{m.cards === 1 ? 'In your reviews' : `${m.cards} cards in your reviews`}</span>}
    </div>
  )
}

/** The image large, with the words it stands for under it. */
function Viewer({ m, onAsk, onRemember, onRemove, close }: { m: Mark; onAsk: () => void; onRemember: () => void; onRemove: () => void; close: () => void }) {
  const [sure, setSure] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} className="viewer" onClose={close} onClick={(e) => { if (e.target === ref.current) close() }} aria-label={m.title}>
      <div className="stack gap-16">
        <img src={`/api/marks/${m.id}/image`} alt={m.body} />
        <div className="stack gap-4">
          <span className="strong">{m.title}</span>
          <span className="muted">{m.body}</span>
        </div>
        <blockquote className="cite tall">{m.quote}</blockquote>
        <div className="row">
          <button className="btn primary" onClick={close}>Close</button>
          <button className="btn secondary" onClick={onRemember}>Remember</button>
          <button className="btn quiet" onClick={onAsk}>Change it</button>
          <button className={`btn quiet ${sure ? 'danger' : ''}`} onClick={() => (sure ? onRemove() : setSure(true))}>{sure ? 'Remove it for good' : 'Remove'}</button>
        </div>
      </div>
    </dialog>
  )
}
