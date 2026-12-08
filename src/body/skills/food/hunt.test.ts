import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import type { BodyContext } from '../../context.js'
import { hunt } from './hunt.js'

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

describe('hunt', () => {
  it('waits a moment for the first animal to come into view before giving up', async () => {
    const clock = fakeClock()
    const ctx = {
      // The test double exposes only what finding an animal reads.
      bot: { entity: { position: new Vec3(0, 64, 0) }, entities: {} } as unknown as Bot,
      clock,
      record: vi.fn(),
      onPathError: vi.fn(),
    } satisfies BodyContext

    const result = await hunt(ctx, { animal: 'cow', count: 1 })

    expect(result).toMatchObject({ ok: false, code: 'TARGET_GONE' })
    expect(clock.now()).toBeGreaterThanOrEqual(3_000)
    expect(clock.sleep).toHaveBeenCalled()
  })
})
