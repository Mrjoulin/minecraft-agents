import { describe, expect, it } from 'vitest'
import { Vec3 } from 'vec3'
import { checkStep } from './dig-down-safe.js'

const current = new Vec3(0, 64, 0)
const lookup = (blocks: Record<string, string>) => (position: { x: number; y: number; z: number }) => {
  const name = blocks[`${position.x},${position.y},${position.z}`]
  return name === undefined ? { name: 'air' } : { name }
}

describe('checkStep', () => {
  it('accepts a step with a solid floor and open foot and head space', () => {
    const result = checkStep(
      current,
      1,
      0,
      lookup({
        '1,62,0': 'stone',
        '1,63,0': 'stone',
        '1,64,0': 'stone',
      }),
    )
    expect(result.safe).toBe(true)
  })

  it('refuses a step with no floor below the landing', () => {
    const result = checkStep(current, 1, 0, lookup({}))
    expect(result.safe).toBe(false)
    expect(result.reason).toContain('no solid floor')
  })

  it('refuses a step into lava or water', () => {
    const lava = checkStep(current, 1, 0, lookup({ '1,63,0': 'lava', '1,62,0': 'stone' }))
    expect(lava.safe).toBe(false)
    expect(lava.reason).toContain('lava')
    const water = checkStep(current, 1, 0, lookup({ '1,64,0': 'water', '1,62,0': 'stone' }))
    expect(water.safe).toBe(false)
    expect(water.reason).toContain('water')
  })

  it('refuses a step beside a lava pocket that digging could open', () => {
    const result = checkStep(
      current,
      0,
      1,
      lookup({
        '0,63,1': 'stone',
        '0,62,1': 'stone',
        '1,63,1': 'lava',
      }),
    )
    expect(result.safe).toBe(false)
    expect(result.reason).toContain('lava near')
  })
})
