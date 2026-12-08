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
  blocked: { fight: false, flee: false, swim: false },
  ...patch,
})

describe('decideReaction', () => {
  it('does nothing when no mob is near', () => {
    expect(decideReaction(input({}))).toBeUndefined()
    expect(decideReaction(input({ threats: [threat(1, 'zombie', 12)] }))).toBeUndefined()
  })

  it('fights the nearest mob when healthy', () => {
    const threats = [threat(1, 'zombie', 2), threat(2, 'skeleton', 4)]
    expect(decideReaction(input({ threats }))).toEqual({ kind: 'fight', id: 1 })
  })

  it('runs from a mob a blow does not answer, or when weak', () => {
    const from = { x: 2, y: 64, z: 0 }
    expect(decideReaction(input({ threats: [threat(1, 'creeper', 2)] }))).toEqual({ kind: 'flee', from })
    expect(decideReaction(input({ threats: [threat(1, 'zombie', 2)], health: FIGHT_MIN_HEALTH }))).toEqual({
      kind: 'flee',
      from,
    })
  })

  it('falls back to fighting when running has just failed, even when weak or against a creeper', () => {
    const blocked = { fight: false, flee: true, swim: false }
    expect(decideReaction(input({ threats: [threat(1, 'zombie', 2)], health: 4, blocked }))).toEqual({
      kind: 'fight',
      id: 1,
    })
    expect(decideReaction(input({ threats: [threat(3, 'creeper', 2)], blocked }))).toEqual({
      kind: 'fight',
      id: 3,
    })
  })

  it('runs instead when fighting has just failed, and does nothing when both have', () => {
    const threats = [threat(1, 'zombie', 2)]
    expect(decideReaction(input({ threats, blocked: { fight: true, flee: false, swim: false } }))?.kind).toBe(
      'flee',
    )
    expect(
      decideReaction(input({ threats, blocked: { fight: true, flee: true, swim: false } })),
    ).toBeUndefined()
  })

  it('goes for a shooter far away only just after being hurt', () => {
    const threats = [threat(7, 'skeleton', 16)]
    expect(decideReaction(input({ threats, sinceHurtMs: 500 }))).toEqual({ kind: 'fight', id: 7 })
    expect(decideReaction(input({ threats, sinceHurtMs: HURT_MEMORY_MS + 1 }))).toBeUndefined()
  })
})
