import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { expect, it, vi } from 'vitest'
import { systemClock } from '../runtime/index.js'
import { lookAtSafely, type BodyContext } from './context.js'

it('releases the caller when a bot stops acknowledging turns', async () => {
  vi.useFakeTimers()
  let release: (() => void) | undefined
  const look = new Promise<void>((resolve) => {
    release = resolve
  })
  const record = vi.fn()
  const ctx: BodyContext = {
    // The test double handles only this helper's look operation.
    bot: { username: 'Worker', lookAt: () => look } as unknown as Bot,
    clock: systemClock,
    record,
    onPathError: vi.fn(),
  }
  const turning = lookAtSafely(ctx, new Vec3(1, 0, 0))
  try {
    await vi.advanceTimersByTimeAsync(3_000)
    expect(record).toHaveBeenCalledWith('body', {
      agent: 'Worker',
      where: 'lookAt',
      message: 'lookAt timed out after 3000 ms',
    })
  } finally {
    release?.()
    await turning
    vi.useRealTimers()
  }
})
