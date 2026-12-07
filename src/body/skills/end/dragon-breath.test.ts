import { describe, expect, it } from 'vitest'
import { position } from '../../../runtime/index.js'
import { chooseBreathRetreat } from './dragon-breath.js'

describe('chooseBreathRetreat', () => {
  it('takes the supported escape that reduces the deepest exposure to overlapping clouds', () => {
    const from = position(0, 62, 0)
    const east = position(1, 62, 0)
    const clouds = [
      { center: position(0, 62, -0.8), radius: 3 },
      { center: position(1.2, 62, 0), radius: 1.5 },
    ]

    expect(chooseBreathRetreat(from, clouds, ({ x, z }) => x === east.x && z === east.z)).toEqual(east)
  })

  it('uses a shorter verified retreat when no full step has footing', () => {
    const from = position(0, 62, 0)
    const short = position(-0.5, 62, 0)
    const clouds = [{ center: position(1, 62, 0), radius: 3 }]

    expect(chooseBreathRetreat(from, clouds, ({ x, z }) => x === short.x && z === short.z)).toEqual(short)
  })
})
