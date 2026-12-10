import { describe, expect, it } from 'vitest'
import { ablationMatrix } from './experiments/conditions.js'
import {
  BASELINE_VARIANT,
  findVariant,
  overridesOf,
  variantNames,
  VARIANTS,
  workerNames,
} from './variants.js'

describe('the variant registry', () => {
  it('starts from a baseline without overrides', () => {
    expect(findVariant(BASELINE_VARIANT)?.overrides).toEqual({})
  })

  it('gives every other variant at least one override on a known axis', () => {
    const axes = [
      'personas',
      'factTools',
      'commanderModel',
      'workers',
      'revisionLimits',
      'commanderBriefing',
      'teamMode',
    ]
    for (const [id, variant] of Object.entries(VARIANTS)) {
      if (id === BASELINE_VARIANT) continue
      expect(Object.keys(variant.overrides).length, id).toBeGreaterThan(0)
      for (const axis of Object.keys(variant.overrides)) expect(axes, id).toContain(axis)
    }
  })

  it('hands the speedrun route only to the variant that names it (#172)', () => {
    expect(overridesOf('speedrun-briefing')).toEqual({ commanderBriefing: 'speedrun-route' })
    expect(findVariant(BASELINE_VARIANT)?.overrides.commanderBriefing).toBeUndefined()
  })

  it('derives one condition per variant, baseline first', () => {
    expect(ablationMatrix().map((c) => c.id)).toEqual([
      BASELINE_VARIANT,
      ...variantNames().filter((id) => id !== BASELINE_VARIANT),
    ])
  })

  it('falls back to no overrides for an unknown or absent variant name', () => {
    expect(findVariant('no-such-variant')).toBeNull()
    expect(overridesOf(undefined)).toEqual({})
    expect(overridesOf('no-such-variant')).toEqual({})
  })
})

describe('workerNames for a variant', () => {
  const all = ['X', 'Bram', 'Zed', 'Odo', 'Lina']

  it('keeps the whole team when the variant does not set a worker count', () => {
    expect(workerNames(all, 'X', {})).toEqual(['X', 'Bram', 'Zed', 'Odo', 'Lina'])
    expect(workerNames(all, 'X', { personas: 'oracle' })).toEqual(['X', 'Bram', 'Zed', 'Odo', 'Lina'])
  })

  it('cuts the workers to the variant count, commander first', () => {
    expect(workerNames(all, 'X', { workers: 2 })).toEqual(['X', 'Bram', 'Zed'])
    expect(workerNames(all, 'X', { workers: 0 })).toEqual(['X'])
  })

  it('keeps only workers when there is no commander in the roster', () => {
    expect(workerNames(all, 'Nobody', { workers: 2 })).toEqual(['X', 'Bram'])
    expect(workerNames(all, null, { workers: 2 })).toEqual(['X', 'Bram'])
  })
})
