import { describe, expect, it, vi } from 'vitest'
import { Vec3 } from 'vec3'
import { systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { goNear } from '../prototype/index.js'
import { createEndCrystalAccess, crystalFiringStances } from './crystal-access.js'

vi.mock('../prototype/index.js', () => ({ goNear: vi.fn() }))

describe('crystal firing stances', () => {
  it('moves to verified footing with a clear projected arc and rechecks from the live stance', async () => {
    const full = { name: 'end_stone', shapes: [[0, 0, 0, 1, 1, 1]] }
    const air = { name: 'air', shapes: [] }
    const blockAt = vi.fn(({ x, y, z }: Vec3) => {
      if (z !== 0 || ![16, -16, 24].includes(x)) return null
      if (x === 16 && y >= 64) return full
      if (x === 24) return y <= 69 ? full : air
      return y === 63 ? full : air
    })
    const pos = new Vec3(20.5, 64, 0.5)
    const entity = { position: pos, eyeHeight: 1.62 }
    const target = {
      id: 8,
      isValid: true,
      height: 2,
      position: new Vec3(0.5, 68, 0.5),
      velocity: new Vec3(0, 0, 0),
    } as unknown as BodyContext['bot']['entity']
    const raycast = vi.fn((origin: Vec3) => {
      expect(entity.position).toBe(pos)
      return origin.x > 0 ? { position: new Vec3(19, 70, 0) } : null
    })
    const bot = {
      blockAt,
      entity,
      entities: { [target.id]: target },
      game: { dimension: 'the_end' },
      world: { raycast },
    } as unknown as BodyContext['bot']
    const clearStance = new Vec3(-15.5, 64, 0.5)
    const hasAim = vi.fn(() => entity.position === clearStance)
    vi.mocked(goNear).mockImplementation(() => {
      entity.position = clearStance
      return Promise.resolve(true)
    })
    const ctx = { bot, clock: systemClock, record: vi.fn(), onPathError: vi.fn() }

    expect(crystalFiringStances(bot, target.position)).toEqual([new Vec3(24.5, 70, 0.5), clearStance])
    const result = await createEndCrystalAccess(hasAim)(ctx, target, new AbortController().signal)

    expect(result).toMatchObject({ ok: true })
    expect(goNear).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ bot }),
      clearStance.floored(),
      0,
      4_000,
    )
    expect(raycast).toHaveBeenCalled()
    expect(hasAim).toHaveBeenCalledExactlyOnceWith(bot, target)
    expect(bot.hawkEye).toBeUndefined()
  })
})
