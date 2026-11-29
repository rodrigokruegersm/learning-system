/** Checks on a diagram before it is kept. It is only ever shown as an image, so nothing in it can run. */

const attr = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`).exec(tag)?.[1]
const num = (v: string | undefined) => (v === undefined ? NaN : parseFloat(v))

/** Problems that make the diagram unusable, in words the tutor can act on. */
export function svgProblems(svg: string): string[] {
  const out: string[] = []
  if (!/^<svg[\s>]/.test(svg) || !/<\/svg>$/.test(svg)) return ['It must be one <svg> element and nothing else.']
  if (!/viewBox\s*=/.test(svg)) out.push('The <svg> needs a viewBox.')
  if (/<(script|foreignObject|image|iframe|use|animate|set)\b/i.test(svg) || /\son\w+\s*=/i.test(svg) || /(href|src)\s*=\s*["'](?!#)/i.test(svg) || /url\(\s*['"]?(?!#)/i.test(svg) || /@import/i.test(svg)) out.push('It may not contain scripts, images, links, foreignObject or anything loaded from outside.')
  const stack: string[] = []
  for (const m of svg.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(\/?)([a-zA-Z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^"'<>])*?)(\/?)>/g)) {
    if (m[1]) {
      if (stack.pop() !== m[2]) return [...out, `The XML is not well formed near </${m[2]}>.`]
    } else if (!m[4]) stack.push(m[2])
  }
  if (stack.length) out.push(`The XML is not well formed: <${stack.at(-1)}> is never closed.`)
  if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i.test(svg)) out.push('Write & as &amp; in text.')
  return out
}

type Box = { x1: number; y1: number; x2: number; y2: number; text: string }

/** Text that runs off the edge or over other text. Only text without a transform can be measured. */
export function svgLayoutProblems(svg: string): string[] {
  const [vx, vy, vw, vh] = (attr(/<svg[^>]*>/.exec(svg)?.[0] ?? '', 'viewBox') ?? '').split(/[\s,]+/).map(Number)
  if (!(vw > 0 && vh > 0)) return []
  const boxes: Box[] = []
  // A group's font size and anchor apply to the text inside it.
  const groups: { size: number; anchor: string; moved: boolean }[] = [{ size: num(attr(/<svg[^>]*>/.exec(svg)?.[0] ?? '', 'font-size')) || 16, anchor: 'start', moved: false }]
  for (const m of svg.matchAll(/<g\b[^>]*?(\/?)>|<\/g>|<text\b([^>]*)>([\s\S]*?)<\/text>/g)) {
    const top = groups[groups.length - 1]
    if (m[0].startsWith('</g')) { if (groups.length > 1) groups.pop(); continue }
    if (m[0].startsWith('<g')) {
      if (!m[1]) groups.push({ size: num(attr(m[0], 'font-size')) || top.size, anchor: attr(m[0], 'text-anchor') ?? top.anchor, moved: top.moved || /\stransform=/.test(m[0]) })
      continue
    }
    const tag = `<text ${m[2]}`
    if (top.moved || /\stransform=/.test(tag)) continue
    const lines = [...m[3].matchAll(/<tspan\b([^>]*)>([\s\S]*?)<\/tspan>/g)]
    let y = num(attr(tag, 'y')) || 0
    for (const [inner, body] of lines.length ? lines.map((l) => [`<tspan ${l[1]}`, l[2]] as const) : [['', m[3]] as const]) {
      const size = num(attr(inner, 'font-size')) || num(attr(tag, 'font-size')) || top.size
      const dy = attr(inner, 'dy')
      y = Number.isNaN(num(attr(inner, 'y'))) ? y + (dy ? (dy.endsWith('em') ? num(dy) * size : num(dy)) : 0) : num(attr(inner, 'y'))
      const x = Number.isNaN(num(attr(inner, 'x'))) ? num(attr(tag, 'x')) || 0 : num(attr(inner, 'x'))
      const text = body.replace(/<[^>]+>/g, '').replace(/&\w+;/g, 'x').trim()
      if (!text) continue
      const w = text.length * size * 0.54
      const a = attr(inner, 'text-anchor') ?? attr(tag, 'text-anchor') ?? top.anchor
      const x1 = a === 'middle' ? x - w / 2 : a === 'end' ? x - w : x
      boxes.push({ x1, x2: x1 + w, y1: y - size * 0.75, y2: y + size * 0.2, text })
    }
  }
  const out: string[] = []
  const name = (b: Box) => `"${b.text.slice(0, 40)}"`
  for (const b of boxes) if (b.x1 < vx - 4 || b.x2 > vx + vw + 4 || b.y1 < vy - 4 || b.y2 > vy + vh + 4) out.push(`The text ${name(b)} runs off the edge.`)
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    if (Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 6 && Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > 3) out.push(`The texts ${name(a)} and ${name(b)} overlap.`)
  }))
  return out.slice(0, 12)
}
