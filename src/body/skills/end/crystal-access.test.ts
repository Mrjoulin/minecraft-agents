import { describe, expect, it, vi } from 'vitest'
import { Vec3 } from 'vec3'
import type { BodyContext } from '../../context.js'
import { crystalFiringStances } from './crystal-access.js'

describe('crystal firing stances', () => {
  it('uses observed full footing and clear body space outside the blast radius', () => {
    const full = { name: 'end_stone', shapes: [[0, 0, 0, 1, 1, 1]] }
    const air = { name: 'air', shapes: [] }
    const blockAt = vi.fn(({ x, y, z }: Vec3) => {
      if (z !== 0 || ![16, -16, 24].includes(x)) return null
      if (x === 16 && y >= 64) return full
      if (x === 24) return y <= 69 ? full : air
      return y === 63 ? full : air
    })
    const pos = new Vec3(20.5, 64, 0.5)
    const bot = { blockAt, entity: { position: pos } } as unknown as BodyContext['bot']
    const target = new Vec3(0.5, 68, 0.5)

    expect(crystalFiringStances(bot, target)).toEqual([new Vec3(24.5, 70, 0.5), new Vec3(-15.5, 64, 0.5)])
  })
})
