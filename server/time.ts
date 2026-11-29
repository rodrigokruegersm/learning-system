/** A study day starts at 04:00 local time, as in Anki. */
export const ROLLOVER_HOUR = 4
export const DAY_MS = 86_400_000

export function dayStart(ts: number): number {
  const d = new Date(ts)
  d.setHours(d.getHours() - ROLLOVER_HOUR)
  d.setHours(ROLLOVER_HOUR, 0, 0, 0)
  return d.getTime()
}

export function dayEnd(ts: number): number {
  const d = new Date(dayStart(ts))
  d.setDate(d.getDate() + 1)
  return d.getTime()
}

/** Whole study days from `from` to `to` (0 when both fall on the same study day). */
export function dayDiff(from: number, to: number): number {
  return Math.round((dayStart(to) - dayStart(from)) / DAY_MS)
}

/** Interval label in Anki's style: <10m, 3h, 4d, 2.3mo, 1.5y. */
export function intervalLabel(ms: number): string {
  const min = ms / 60_000
  if (min < 60) return `<${Math.max(1, Math.round(min))}m`
  const hours = min / 60
  if (hours < 24) return `${Math.round(hours)}h`
  const days = hours / 24
  if (days < 30) return `${Math.max(1, Math.round(days))}d`
  if (days < 365) return `${trim(days / 30)}mo`
  return `${trim(days / 365)}y`
}

function trim(n: number): string {
  return n.toFixed(1).replace(/\.0$/, '')
}
