import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { expect, it, vi } from 'vitest'
import { position, systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { nearestEntity } from './perception.js'

it('ranks only live entities with exposed geometry visible from the bot’s real eyes', () => {
  const entity = (id: number, x: number, opts = { valid: true, name: 'blaze' }) => ({
    id,
    name: opts.name,
    position: new Vec3(x, 64, 0.5),
    height: 2,
    isValid: opts.valid,
  })
  const eye = new Vec3(0.5, 65.62, 0.5)
  const raycast = vi.fn((origin: Vec3, direction: Vec3, range: number) => {
    const target = origin.plus(direction.scaled(range))
    if (target.x < 4 || (target.x < 5 && target.y < 65.5)) return { position: new Vec3(2, 65, 0) }
    return null
  })
  const ctx = {
    bot: {
      entity: { position: new Vec3(0.5, 64, 0.5), eyeHeight: 1.62 },
      entities: {
        1: entity(1, 1.5, { valid: false, name: 'blaze' }),
        2: entity(2, 3.5),
        3: entity(3, 4.5),
        4: entity(4, 8.5),
        5: { ...entity(5, 9.5, { valid: true, name: 'piglin' }), metadata: [true] },
        6: entity(6, 32.5),
        7: entity(90, 2.5),
      },
      world: { raycast, getColumn: (x: number) => (x === 1 ? null : {}) },
    } as unknown as Bot,
    record: vi.fn(),
    clock: systemClock,
    onPathError: vi.fn(),
  } satisfies BodyContext

  expect(nearestEntity(ctx, ['blaze'], 10)?.id).toBe(3)
  expect(nearestEntity(ctx, ['blaze'], 4, position(7, 64, 0.5))?.id).toBe(4)
  expect(nearestEntity(ctx, ['blaze'], 1, position(32.5, 64, 0.5))).toBeNull()
  expect(nearestEntity(ctx, ['piglin'], 10)?.id).toBe(5)
  expect(raycast).toHaveBeenCalled()
  for (const [origin] of raycast.mock.calls) expect(origin).toEqual(eye)
})
