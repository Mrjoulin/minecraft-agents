import { describe, expect, it } from 'vitest'
import { AIR_ALARM_LEVEL, headUnderwater } from './breath.js'

describe('headUnderwater', () => {
  it('is false in open air with a full gauge', () => {
    expect(headUnderwater([{ name: 'air' }, null], 20)).toBe(false)
    expect(headUnderwater([{ name: 'air' }], undefined)).toBe(false)
  })
  it('sees water, sea plants and waterlogged blocks', () => {
    expect(headUnderwater([{ name: 'water' }], 20)).toBe(true)
    expect(headUnderwater([{ name: 'air' }, { name: 'tall_seagrass' }], 20)).toBe(true)
    expect(headUnderwater([{ name: 'oak_slab', isWaterlogged: true }], 20)).toBe(true)
  })
  it('trusts a falling air gauge when the blocks look dry', () => {
    expect(headUnderwater([{ name: 'air' }], AIR_ALARM_LEVEL)).toBe(true)
    expect(headUnderwater([{ name: 'air' }], AIR_ALARM_LEVEL + 1)).toBe(false)
  })
})
