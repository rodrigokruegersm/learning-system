import type { DB } from './db.ts'

export type DeckOptions = {
  newPerDay: number
  maxReviewsPerDay: number
  learningSteps: string
  relearningSteps: string
  desiredRetention: number
  maximumInterval: number
  leechThreshold: number
  leechAction: 'suspend' | 'tag'
  buryNewSiblings: boolean
  buryReviewSiblings: boolean
  newOrder: 'oldest' | 'random'
}

export const DEFAULT_OPTIONS: DeckOptions = {
  newPerDay: 20,
  maxReviewsPerDay: 200,
  learningSteps: '1m 10m',
  relearningSteps: '10m',
  desiredRetention: 0.9,
  maximumInterval: 36500,
  leechThreshold: 8,
  leechAction: 'suspend',
  buryNewSiblings: true,
  buryReviewSiblings: true,
  newOrder: 'oldest',
}

const STEP = /^\d+(\.\d+)?[smhd]$/

export function parseSteps(text: string): string[] {
  const steps = text.trim().split(/\s+/).filter(Boolean)
  for (const s of steps) if (!STEP.test(s)) throw new Error(`"${s}" is not a step. Write steps like 1m 10m 1d.`)
  return steps
}

/** Validate a partial options object from the client and return clean values. */
export function cleanOptions(input: Partial<DeckOptions>): Partial<DeckOptions> {
  const out: Partial<DeckOptions> = {}
  const int = (v: unknown, min: number, max: number, name: string) => {
    const n = Number(v)
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${name} must be between ${min} and ${max}.`)
    return Math.round(n)
  }
  if (input.newPerDay !== undefined) out.newPerDay = int(input.newPerDay, 0, 9999, 'New cards a day')
  if (input.maxReviewsPerDay !== undefined) out.maxReviewsPerDay = int(input.maxReviewsPerDay, 0, 9999, 'Maximum reviews a day')
  if (input.maximumInterval !== undefined) out.maximumInterval = int(input.maximumInterval, 1, 36500, 'Maximum interval')
  if (input.leechThreshold !== undefined) out.leechThreshold = int(input.leechThreshold, 1, 99, 'Leech threshold')
  if (input.desiredRetention !== undefined) {
    const r = Number(input.desiredRetention)
    if (!(r >= 0.7 && r <= 0.97)) throw new Error('Desired retention must be between 70% and 97%.')
    out.desiredRetention = Math.round(r * 100) / 100
  }
  if (input.learningSteps !== undefined) out.learningSteps = parseSteps(input.learningSteps).join(' ')
  if (input.relearningSteps !== undefined) out.relearningSteps = parseSteps(input.relearningSteps).join(' ')
  if (input.leechAction !== undefined) out.leechAction = input.leechAction === 'tag' ? 'tag' : 'suspend'
  if (input.newOrder !== undefined) out.newOrder = input.newOrder === 'random' ? 'random' : 'oldest'
  if (input.buryNewSiblings !== undefined) out.buryNewSiblings = !!input.buryNewSiblings
  if (input.buryReviewSiblings !== undefined) out.buryReviewSiblings = !!input.buryReviewSiblings
  return out
}

type DeckRow = { id: number; parent_id: number | null; options: string | null }

/** Options for a deck: its own, else the nearest ancestor's, else the defaults. */
export async function resolveOptions(db: DB, deckId: number): Promise<{ options: DeckOptions; ownerId: number | null }> {
  let id: number | null = deckId
  for (let guard = 0; id !== null && guard < 50; guard++) {
    const row: DeckRow | undefined = await db.get<DeckRow>('SELECT id, parent_id, options FROM decks WHERE id = ?', id)
    if (!row) break
    if (row.options) return { options: { ...DEFAULT_OPTIONS, ...JSON.parse(row.options) }, ownerId: row.id }
    id = row.parent_id
  }
  return { options: { ...DEFAULT_OPTIONS }, ownerId: null }
}
