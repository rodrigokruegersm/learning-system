import { describe, expect, it } from 'vitest'
import { openDb } from '../server/db.ts'
import { computeLevel, computeStreaks, getProgress, recordActivity } from '../server/progress.ts'

describe('daily streak, XP and activity tracking', () => {
  it('logs login once per day without completing the daily goal until a learning action happens', async () => {
    const db = openDb(':memory:')
    const first = await recordActivity(db, { kind: 'login', day: '2026-12-05', label: 'Checked in', oncePerDay: true })
    expect(first.logged).toBe(true)
    expect(first.xp).toBe(5)
    expect(first.progress.checkedInToday).toBe(true)
    expect(first.progress.completedToday).toBe(false)
    expect(first.progress.streak).toBe(0)

    const dup = await recordActivity(db, { kind: 'login', day: '2026-12-05', label: 'Checked in', oncePerDay: true })
    expect(dup.logged).toBe(false)
    expect(dup.progress.totalXp).toBe(5)

    const pass = await recordActivity(db, { kind: 'passage', day: '2026-12-05', xp: 15, label: 'Chapter 8', refId: 20013, oncePerRefPerDay: true })
    expect(pass.logged).toBe(true)
    expect(pass.progress.completedToday).toBe(true)
    expect(pass.progress.streak).toBe(1)
    expect(pass.progress.quests.passage.done).toBe(true)
    expect(pass.progress.totalXp).toBe(20)

    const dupPass = await recordActivity(db, { kind: 'passage', day: '2026-12-05', xp: 15, label: 'Chapter 8', refId: 20013, oncePerRefPerDay: true })
    expect(dupPass.logged).toBe(false)
    await db.close()
  })

  it('computes consecutive streaks, alive-from-yesterday streaks, and best streak across gaps', () => {
    const days = new Set(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-05'])
    // On Dec 6, yesterday (Dec 5) was completed so current streak is still 1, while best streak is 3.
    expect(computeStreaks(days, '2026-12-06')).toEqual({ streak: 1, bestStreak: 3 })
    // On Dec 5 itself, streak is 1.
    expect(computeStreaks(days, '2026-12-05')).toEqual({ streak: 1, bestStreak: 3 })
    // On Dec 7 (missed Dec 6), current streak resets to 0, best streak remains 3.
    expect(computeStreaks(days, '2026-12-07')).toEqual({ streak: 0, bestStreak: 3 })
  })

  it('tracks multi-day progress, quests, and levels cleanly', async () => {
    const db = openDb(':memory:')
    await recordActivity(db, { kind: 'passage', day: '2026-12-03', xp: 20 })
    await recordActivity(db, { kind: 'deck', day: '2026-12-04', xp: 40 })
    await recordActivity(db, { kind: 'card', day: '2026-12-05', xp: 10 })
    await recordActivity(db, { kind: 'learning', day: '2026-12-05', xp: 35, label: 'Bet on yourself' })

    const p = await getProgress(db, '2026-12-05')
    expect(p.streak).toBe(3)
    expect(p.bestStreak).toBe(3)
    expect(p.totalActiveDays).toBe(3)
    expect(p.totalXp).toBe(105)
    expect(p.level.number).toBe(2)
    expect(p.level.title).toBe('Active Reader')
    expect(p.quests.deck.done).toBe(true)
    expect(p.quests.learning.done).toBe(true)
    expect(p.quests.passage.done).toBe(false)
    expect(p.week).toHaveLength(7)
    expect(p.week[6]?.isToday).toBe(true)
    expect(p.week[6]?.completed).toBe(true)
    await db.close()
  })

  it('scales levels smoothly beyond Master Learner', () => {
    expect(computeLevel(0).number).toBe(1)
    expect(computeLevel(100).number).toBe(2)
    expect(computeLevel(4500)).toMatchObject({ number: 9, title: 'Grandmaster', xpIntoLevel: 500, xpForNext: 1000, pct: 50 })
  })
})
