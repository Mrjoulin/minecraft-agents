import type { Bot } from 'mineflayer'
import { describe, expect, it } from 'vitest'
import { readDragonPhase } from './dragon-phase.js'

const DRAGON = 19

function observer(value: unknown, { name = 'ender_dragon', valid = true, phaseKey = true } = {}) {
  // Only the fields used for the observed phase are needed here.
  return {
    entities: { [DRAGON]: { name, isValid: valid, metadata: [5, value] } },
    registry: {
      entitiesByName: { ender_dragon: { metadataKeys: phaseKey ? ['flags', 'phase'] : ['flags'] } },
    },
  } as unknown as Pick<Bot, 'entities' | 'registry'>
}

describe('dragon phase', () => {
  it.each([
    [2, 'approaching', false],
    [3, 'landing', false],
    [4, 'takeoff', false],
    [5, 'breathing', true],
    [6, 'searching', true],
    [7, 'roaring', true],
    [9, 'dying', false],
    [10, 'hovering', false],
  ])('decodes phase %i from the registry metadata slot', (value, phase, perched) => {
    expect(readDragonPhase(observer(value), DRAGON)).toEqual({ phase, perched })
  })

  it('returns no observation when metadata or the visible dragon is missing', () => {
    expect(readDragonPhase(observer(undefined), DRAGON)).toBeNull()
    expect(readDragonPhase(observer(6, { valid: false }), DRAGON)).toBeNull()
    expect(readDragonPhase(observer(6, { name: 'end_crystal' }), DRAGON)).toBeNull()
    expect(readDragonPhase(observer(6, { phaseKey: false }), DRAGON)).toBeNull()
    expect(readDragonPhase(observer(6), DRAGON + 1)).toBeNull()
  })

  it.each(['6', 5.5, 11])('rejects a phase outside the protocol values (%p)', (value) => {
    expect(readDragonPhase(observer(value), DRAGON)).toBeNull()
  })
})
