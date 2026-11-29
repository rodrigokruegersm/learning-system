export type Para = { start: number; text: string }

/** A section's paragraphs with where each begins. The server and the page must agree on these. */
export function paragraphs(text: string): Para[] {
  const out: Para[] = []
  let at = 0
  for (const part of text.split('\n\n')) {
    const t = part.trim()
    if (t) out.push({ start: at + part.indexOf(t), text: t })
    at += part.length + 2
  }
  return out
}

/** A short line standing alone between longer paragraphs is a heading; a run of short lines is a list. */
export function isHeading(ps: Para[], i: number): boolean {
  const short = (p?: Para) => !!p && p.text.length < 80
  return short(ps[i]) && !/[.,;:!?”"’]$/.test(ps[i].text) && !short(ps[i - 1]) && !short(ps[i + 1]) && i < ps.length - 1
}
