import { describe, expect, it } from 'vitest'
import type { Threat } from './hazards.js'
import { decideReaction, FIGHT_MIN_HEALTH, HURT_MEMORY_MS, type ReactionInput } from './reaction.js'

const threat = (id: number, name: string, distance: number): Threat => ({
  id,
  name,
  distance,
  at: { x: distance, y: 64, z: 0 },
})
const input = (patch: Partial<ReactionInput>): ReactionInput => ({
  threats: [],
  sinceHurtMs: null,
  health: 20,
  hasSword: true,
  ...patch,
})

describe('decideReaction', () => {
  it('does nothing when no mob is near', () => {
    expect(decideReaction(input({}))).toBeUndefined()
    expect(decideReaction(input({ threats: [threat(1, 'zombie', 12)] }))).toBeUndefined()
  })

  it('fights the nearest mob when healthy and armed', () => {
    const threats = [threat(1, 'zombie', 2), threat(2, 'skeleton', 4)]
    expect(decideReaction(input({ threats }))).toEqual({ kind: 'fight', id: 1 })
  })

  it('runs from the mob without a sword or at low health', () => {
    const threats = [threat(1, 'zombie', 2)]
    const from = { x: 2, y: 64, z: 0 }
    expect(decideReaction(input({ threats, hasSword: false }))).toEqual({ kind: 'flee', from })
    expect(decideReaction(input({ threats, health: FIGHT_MIN_HEALTH }))).toEqual({ kind: 'flee', from })
  })

  it('runs from mobs a sword does not answer', () => {
    const reaction = decideReaction(input({ threats: [threat(1, 'creeper', 3)] }))
    expect(reaction?.kind).toBe('flee')
  })

  it('goes for a shooter far away only just after being hurt', () => {
    const threats = [threat(7, 'skeleton', 16)]
    expect(decideReaction(input({ threats, sinceHurtMs: 500 }))).toEqual({ kind: 'fight', id: 7 })
    expect(decideReaction(input({ threats, sinceHurtMs: HURT_MEMORY_MS + 1 }))).toBeUndefined()
  })
})
