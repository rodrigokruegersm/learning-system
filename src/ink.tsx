import { getStroke } from 'perfect-freehand'
import { memo } from 'react'
import type { Stroke } from './api.ts'

/** Every page is laid out at this width, so a stroke always sits where it was drawn. */
export const PAGE = 680

/** The outline of a stroke as an SVG path. */
export function strokePath(s: Stroke): string {
  // A mouse reports the same pressure all along; speed stands in for it then.
  const flat = s.points.every((p) => p[2] === s.points[0][2])
  const o = getStroke(s.points, {
    size: s.tool === 'marker' ? s.size * 5 : s.tool === 'pencil' ? s.size * 0.8 : s.size * 1.2,
    thinning: s.tool === 'pen' ? 0.55 : s.tool === 'pencil' ? 0.25 : 0,
    smoothing: 0.5,
    streamline: 0.4,
    simulatePressure: flat && s.tool !== 'marker',
    start: { cap: true },
    end: { cap: true },
    last: true,
  })
  if (!o.length) return ''
  const n = (v: number) => v.toFixed(1)
  let d = `M${n(o[0][0])} ${n(o[0][1])}Q`
  for (let i = 0; i < o.length; i++) {
    const [x, y] = o[i]
    const [x2, y2] = o[(i + 1) % o.length]
    d += `${n(x)} ${n(y)} ${n((x + x2) / 2)} ${n((y + y2) / 2)} `
  }
  return `${d}Z`
}

const Path = memo(function Path({ s }: { s: Stroke }) {
  return <path d={strokePath(s)} className={`ink-${s.color} ${s.tool}`} />
})

/** Strokes belonging to one paragraph or visual, drawn over it. */
export function Ink({ strokes }: { strokes: Stroke[] }) {
  const under = strokes.filter((s) => s.tool === 'marker')
  const over = strokes.filter((s) => s.tool !== 'marker')
  return (
    <>
      {under.length > 0 && <svg className="ink-layer wash" aria-hidden>{under.map((s, i) => <Path key={i} s={s} />)}</svg>}
      {over.length > 0 && <svg className="ink-layer" aria-hidden>{over.map((s, i) => <Path key={i} s={s} />)}</svg>}
    </>
  )
}
