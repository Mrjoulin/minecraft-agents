import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import type { BodyContext } from '../../context.js'
import { shearSheep } from './shear.js'

function fakeClock() {
  let now = 0
  return {
    now: () => now,
    sleep: vi.fn((ms: number) => {
      now += ms
      return Promise.resolve()
    }),
  }
}

describe('shearSheep', () => {
  it('waits for summoned sheep before giving up', async () => {
    const clock = fakeClock()
    const ctx = {
      // The test double exposes only what the first sighting and equip path read.
      bot: {
        entity: { position: new Vec3(0, 64, 0) },
        entities: {},
        inventory: { items: () => [{ name: 'shears', type: 1, count: 1 }] },
        equip: vi.fn(() => Promise.resolve()),
      } as unknown as Bot,
      clock,
      record: vi.fn(),
      onPathError: vi.fn(),
    } satisfies BodyContext

    const result = await shearSheep(ctx, { count: 1 })

    expect(result).toMatchObject({ ok: false, code: 'TARGET_GONE' })
    expect(clock.now()).toBeGreaterThanOrEqual(3_000)
    expect(clock.sleep).toHaveBeenCalled()
  })
})
