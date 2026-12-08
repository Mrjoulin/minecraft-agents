import { describe, expect, it } from 'vitest'
import { classifyDeath, STALE_DAMAGE_MS, type DamageSnapshot } from './death-cause.js'

const base: DamageSnapshot = {
  at: 1_000,
  hostiles: [],
  projectiles: [],
  inLava: false,
  onFire: false,
  oxygen: 20,
  food: 20,
  fellBlocks: 0,
}
const classify = (patch: Partial<DamageSnapshot>, deathAt = 1_100) =>
  classifyDeath({ ...base, ...patch }, deathAt)

describe('classifyDeath', () => {
  it('is unknown without an observation or when the damage is too old', () => {
    expect(classifyDeath(null, 5_000)).toBe('unknown')
    expect(classify({ hostiles: [{ name: 'zombie', distance: 1 }] }, 1_000 + STALE_DAMAGE_MS + 1)).toBe(
      'unknown',
    )
  })

  it('names the nearest hostile and its distance', () => {
    const hostiles = [
      { name: 'skeleton', distance: 12.4 },
      { name: 'zombie', distance: 1.2 },
    ]
    expect(classify({ hostiles })).toBe('zombie at 1 blocks')
  })

  it('says shot when a projectile was in the air near a hostile', () => {
    const hostiles = [{ name: 'skeleton', distance: 14.2 }]
    const projectiles = [{ name: 'arrow', distance: 2 }]
    expect(classify({ hostiles, projectiles })).toBe('skeleton shot from 14 blocks')
    expect(classify({ projectiles })).toBe('arrow from 2 blocks')
  })

  it('does not call a melee mob a shooter because an old arrow lies nearby', () => {
    const hostiles = [{ name: 'vindicator', distance: 1 }]
    const projectiles = [{ name: 'arrow', distance: 3 }]
    expect(classify({ hostiles, projectiles })).toBe('vindicator at 1 blocks')
  })

  it('ignores sightings beyond the reach of any attack', () => {
    expect(classify({ hostiles: [{ name: 'zombie', distance: 90 }] })).toBe('unknown')
  })

  it('puts the environment before mobs', () => {
    const hostiles = [{ name: 'zombie', distance: 1 }]
    expect(classify({ inLava: true, hostiles })).toBe('lava')
    expect(classify({ oxygen: 0, hostiles })).toBe('drowning')
    expect(classify({ fellBlocks: 7.4, hostiles })).toBe('fall of 7 blocks')
    expect(classify({ fellBlocks: 2, hostiles })).toBe('zombie at 1 blocks')
  })

  it('falls back to starvation and fire', () => {
    expect(classify({ food: 0 })).toBe('starvation')
    expect(classify({ onFire: true })).toBe('fire')
  })
})
