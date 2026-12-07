import { describe, expect, it } from 'vitest'
import { position } from '../../../runtime/index.js'
import { avoidsDragonBreath, chooseBreathRetreat } from './dragon-breath.js'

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

  it('uses the verified east corridor from just west of a cloud only within the exposure limit', () => {
    const from = position(1.71, 61, 24.25)
    const east = position(from.x + 1, from.y, from.z)
    const shortWest = position(from.x - 0.5, from.y, from.z)
    const cloud = { center: position(1.754, 61, 24.168), radius: 3 }
    const supportsEast = ({ x, z }: typeof from) => x === east.x && z === east.z

    expect(avoidsDragonBreath(from, east, [cloud], true)).toBe(false)
    expect(chooseBreathRetreat(from, [cloud], supportsEast)).toEqual(east)
    expect(
      chooseBreathRetreat(
        from,
        [cloud],
        (to) => supportsEast(to) || (to.x === shortWest.x && to.z === from.z),
      ),
    ).toEqual(shortWest)
    const deeper = { center: position(from.x + 0.18, from.y, from.z), radius: cloud.radius }
    expect(chooseBreathRetreat(from, [deeper], supportsEast)).toBeUndefined()
    const other = { center: position(from.x + 0.8, from.y, from.z), radius: 0.15 }
    expect(chooseBreathRetreat(from, [cloud, other], supportsEast)).toBeUndefined()
  })
})
