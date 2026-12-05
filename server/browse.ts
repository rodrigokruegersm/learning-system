import type { DB } from './db.ts'
import { allDecks, fullNameFrom, subtreeIdsFrom, type DeckRow } from './decks.ts'
import { dayEnd, dayStart, DAY_MS } from './time.ts'

export type BrowseRow = {
  id: number
  noteId: number
  question: string
  deck: string
  state: 'New' | 'Learning' | 'Review' | 'Suspended' | 'Buried'
  due: number | null
  interval: number
  lapses: number
  leech: boolean
}

export function stripHtml(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/div|\/p|\/li)\s*\/?>/gi, ' ')
    .replace(/<img[^>]*>/gi, ' [image] ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

type Parsed = { where: string[]; args: (string | number)[] }

/**
 * Search syntax, a small subset of Anki's:
 *   plain words        match the front or back
 *   deck:Name          a deck and its sub-decks ("deck:Two Words" needs quotes)
 *   is:new|learn|review|due|suspended|buried|leech
 *   tag:name           added:7 (days)
 */
export async function parseQuery(db: DB, q: string, now: number, cachedDecks?: DeckRow[]): Promise<Parsed> {
  const where: string[] = []
  const args: (string | number)[] = []
  const tokens = q.match(/(?:[^\s"]+:"[^"]*"|"[^"]*"|\S+)/g) ?? []
  const decks = cachedDecks ?? (await allDecks(db))
  for (const raw of tokens) {
    const m = raw.match(/^(\w+):(.*)$/)
    const value = (m ? m[2] : raw).replace(/^"|"$/g, '')
    if (m && m[1] === 'deck') {
      const hit = decks.filter((d) => d.name.toLowerCase() === value.toLowerCase() || fullNameFrom(d.id, decks).toLowerCase() === value.toLowerCase())
      const ids = [...new Set(hit.flatMap((d) => subtreeIdsFrom(d.id, decks)))]
      where.push(ids.length ? `c.deck_id IN (${ids.map(() => '?').join(',')})` : '1 = 0')
      args.push(...ids)
    } else if (m && m[1] === 'is') {
      const end = dayEnd(now)
      const map: Record<string, [string, number[]]> = {
        new: ['c.state = 0', []],
        learn: ['c.state IN (1, 3)', []],
        review: ['c.state = 2', []],
        due: ['c.suspended = 0 AND c.state != 0 AND c.due < ?', [end]],
        suspended: ['c.suspended = 1', []],
        buried: ['c.buried_until > ?', [now]],
        leech: ['c.leech = 1', []],
      }
      const hit = map[value.toLowerCase()]
      where.push(hit ? hit[0] : '1 = 0')
      if (hit) args.push(...hit[1])
    } else if (m && m[1] === 'tag') {
      where.push("LOWER(' ' || n.tags || ' ') LIKE LOWER(?)")
      args.push(`% ${value} %`)
    } else if (m && m[1] === 'added') {
      where.push('c.created_at >= ?')
      args.push(dayStart(now) - (Math.max(1, Number(value) || 1) - 1) * DAY_MS)
    } else {
      where.push('(LOWER(c.front) LIKE LOWER(?) OR LOWER(c.back) LIKE LOWER(?))')
      args.push(`%${value}%`, `%${value}%`)
    }
  }
  return { where, args }
}

export async function browse(db: DB, q: string, limit = 200, offset = 0, now = Date.now()): Promise<{ rows: BrowseRow[]; total: number }> {
  const decks = await allDecks(db)
  const { where, args } = await parseQuery(db, q, now, decks)
  const cond = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const from = `FROM cards c JOIN notes n ON n.id = c.note_id ${cond}`
  const [totalRow, rows] = await Promise.all([
    db.get<{ n: number }>(`SELECT COUNT(*) AS n ${from}`, ...args),
    db.all<{ id: number; note_id: number; front: string; deck_id: number; state: number; due: number; interval: number; lapses: number; suspended: number; buried_until: number; leech: number }>(
      `SELECT c.id, c.note_id, c.front, c.deck_id, c.state, c.due, c.interval, c.lapses, c.suspended, c.buried_until, c.leech ${from} ORDER BY CASE WHEN c.state = 0 THEN 1 ELSE 0 END, c.due, c.id LIMIT ? OFFSET ?`,
      ...args,
      limit,
      offset,
    ),
  ])
  const total = totalRow!.n
  const names = new Map<number, string>()
  return {
    total,
    rows: rows.map((r) => {
      if (!names.has(r.deck_id)) names.set(r.deck_id, fullNameFrom(r.deck_id, decks))
      const state = r.suspended ? 'Suspended' : r.buried_until > now ? 'Buried' : r.state === 0 ? 'New' : r.state === 2 ? 'Review' : 'Learning'
      return { id: r.id, noteId: r.note_id, question: stripHtml(r.front).slice(0, 200), deck: names.get(r.deck_id)!, state, due: r.state === 0 ? null : r.due, interval: r.interval, lapses: r.lapses, leech: !!r.leech }
    }),
  }
}
