import { DefaultScheduler } from 'ts-fsrs'
import type { DeckOptions } from './options.ts'
import { parseSteps } from './options.ts'
import { intervalLabel } from './time.ts'

/** Card states, as in Anki and FSRS. */
export const State = { New: 0, Learning: 1, Review: 2, Relearning: 3 } as const
export type Rating = 1 | 2 | 3 | 4

/** The scheduler's own card record. Stored as JSON in cards.sched. */
export type Sched = {
  stability: number
  difficulty: number
  state: number
  scheduleStatus: string
  dueAt: string
  lastReviewAt: string | null
  cardId: string
  reps: number
  lapses: number
  scheduledDays: number
  learningStep: number
}

type Engine = {
  newCard(args: { now: Date }): unknown
  preview(args: { card: unknown; now: Date }): Iterable<{ grade: number; card: unknown }>
  review(args: { card: unknown; grade: number; now: Date }): { card: unknown }
}

const engines = new Map<string, Promise<Engine>>()

function engineFor(o: DeckOptions): Promise<Engine> {
  const key = [o.desiredRetention, o.maximumInterval, o.learningSteps, o.relearningSteps].join('|')
  let e = engines.get(key)
  if (!e) {
    e = DefaultScheduler({
      version: 'FSRS-6',
      desiredRetention: o.desiredRetention,
      maximumInterval: o.maximumInterval,
      learningSteps: parseSteps(o.learningSteps),
      relearningSteps: parseSteps(o.relearningSteps),
      enableShortTerm: true,
      enableFuzz: true,
      // Keep the configured learning steps, as Anki does, instead of letting the model skip them.
      allowModelOverride: false,
    } as never) as unknown as Promise<Engine>
    engines.set(key, e)
  }
  return e
}

function revive(s: Sched): unknown {
  return { ...s, dueAt: new Date(s.dueAt), lastReviewAt: s.lastReviewAt ? new Date(s.lastReviewAt) : null }
}

function freeze(card: unknown): Sched {
  return JSON.parse(JSON.stringify(card)) as Sched
}

export async function newSched(o: DeckOptions, now: number): Promise<Sched> {
  return freeze((await engineFor(o)).newCard({ now: new Date(now) }))
}

/** A card that is already in review, e.g. one brought over from Anki. */
export async function reviewSched(o: DeckOptions, now: number, p: { intervalDays: number; dueAt: number; difficulty: number; reps: number; lapses: number }): Promise<Sched> {
  const base = await newSched(o, now)
  const interval = Math.max(1, p.intervalDays)
  return {
    ...base,
    state: State.Review,
    scheduleStatus: 'review',
    stability: interval,
    difficulty: Math.min(10, Math.max(1, p.difficulty)),
    dueAt: new Date(p.dueAt).toISOString(),
    lastReviewAt: new Date(p.dueAt - interval * 86_400_000).toISOString(),
    scheduledDays: interval,
    reps: p.reps,
    lapses: p.lapses,
  }
}

export type Preview = Record<Rating, { label: string; dueAt: number }>

/** What each of the four answers would do to this card right now. */
export async function preview(o: DeckOptions, sched: Sched, now: number): Promise<Preview> {
  const engine = await engineFor(o)
  const out = {} as Preview
  for (const p of engine.preview({ card: revive(sched), now: new Date(now) })) {
    const next = freeze(p.card)
    const dueAt = new Date(next.dueAt).getTime()
    out[p.grade as Rating] = { label: intervalLabel(dueAt - now), dueAt }
  }
  return out
}

export async function answer(o: DeckOptions, sched: Sched, rating: Rating, now: number): Promise<Sched> {
  const engine = await engineFor(o)
  return freeze(engine.review({ card: revive(sched), grade: rating, now: new Date(now) }).card)
}
