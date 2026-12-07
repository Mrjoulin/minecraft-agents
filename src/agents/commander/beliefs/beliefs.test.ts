import { describe, expect, it } from 'vitest'
import { evidenceOf } from './evidence.js'
import type { Perceived } from './perceived.js'
import { createBeliefTracker } from './tracker.js'

const MIN = 60_000
const setting = { dark: false, underground: false, dimension: 'overworld' as const }
const skill = (
  agent: string,
  name: string,
  outcome: 'ok' | 'refused' | 'failed',
  extra: Partial<Extract<Perceived, { type: 'skill' }>> = {},
): Perceived => ({
  type: 'skill',
  agent,
  at: 0,
  skill: name,
  outcome,
  target: null,
  setting,
  ...extra,
})

describe('evidence rules', () => {
  it('reads refusals in the dark and on animals', () => {
    const dark = evidenceOf(skill('Bram', 'branch_mine', 'refused', { setting: { ...setting, dark: true } }))
    expect(dark.find((e) => e.hypothesis === 'dark')).toMatchObject({ weight: 3 })
    const animal = evidenceOf(skill('Lina', 'fight', 'refused', { target: 'cow' }))
    expect(animal.find((e) => e.hypothesis === 'animals')).toMatchObject({ weight: 3 })
    const killed = evidenceOf(skill('Odo', 'hunt', 'ok', { target: 'pig' }))
    expect(killed.find((e) => e.hypothesis === 'animals')?.weight).toBeLessThan(0)
  })

  it('reads audits, held items, words and idleness', () => {
    const audit = evidenceOf({ type: 'audit', agent: 'Odo', at: 0, item: 'diamond', claimed: 3, found: 1 })
    expect(audit.map((e) => e.hypothesis).sort()).toEqual(['armour', 'diamonds', 'hoarding'])
    expect(
      evidenceOf({ type: 'holding', agent: 'Lina', at: 0, item: 'iron_chestplate', count: 1 })[0]?.hypothesis,
    ).toBe('armour')
    const words = evidenceOf({ type: 'heard', agent: 'Bram', at: 0, text: 'It is so dark in this cave' })
    expect(words.map((e) => e.hypothesis)).toContain('dark')
    expect(evidenceOf({ type: 'idle', agent: 'Bram', at: 0, ms: 60_000 })[0]).toMatchObject({
      hypothesis: 'diligent',
      weight: -1,
    })
    const answer = evidenceOf({
      type: 'answer',
      agent: 'Bram',
      at: 0,
      answer: 'refuse',
      reason: 'Not at night',
    })
    expect(answer.map((e) => e.text).join(' ')).toMatch(/refused a mission/)
  })
})

describe('belief tracker', () => {
  it('guesses one trait and one motive per worker and decays old evidence', () => {
    const tracker = createBeliefTracker({ halfLifeMs: 10 * MIN })
    tracker.perceive(skill('Bram', 'branch_mine', 'refused', { setting: { ...setting, dark: true } }))
    tracker.perceive({ type: 'audit', agent: 'Bram', at: 0, item: 'iron_ingot', claimed: 6, found: 2 })
    const belief = tracker.beliefs(0)['Bram']
    expect(belief?.guess).toBe('is afraid of the dark; keeps resources for itself')
    expect(belief?.confidence).toBeGreaterThan(0.5)
    expect(tracker.scores('Bram', 20 * MIN).dark).toBeCloseTo(3 / 4, 5)
    expect(tracker.evidenceLines(0)[0]).toMatch(/^\+ Bram refused branch_mine in the dark/)
  })

  it('says unknown without evidence for a worker', () => {
    const tracker = createBeliefTracker()
    tracker.perceive({ type: 'idle', agent: 'Odo', at: 0, ms: 60_000 })
    expect(tracker.beliefs(0)['Odo']?.guess).toBe('unknown')
  })
})
