import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { expect, it, vi } from 'vitest'
import { position, systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { readChest } from './chests.js'

it('leaves a loaded chest outside interaction reach unopened and reads it from nearby', async () => {
  const botPosition = new Vec3(8, 64, 0)
  const close = vi.fn().mockResolvedValue(undefined)
  const openContainer = vi.fn().mockResolvedValue({
    close,
    containerItems: () => [{ name: 'oak_log', count: 7 }],
  })
  const ctx = {
    bot: {
      entity: { position: botPosition },
      blockAt: () => ({ name: 'chest' }),
      openContainer,
    } as unknown as Bot,
    clock: systemClock,
    record: vi.fn(),
    onPathError: vi.fn(),
  } satisfies BodyContext
  const chestPos = position(0, 64, 0)

  await expect(readChest(ctx, chestPos, /^oak_log$/)).resolves.toBe(0)
  expect(openContainer).not.toHaveBeenCalled()

  botPosition.x = 2
  await expect(readChest(ctx, chestPos, /^oak_log$/)).resolves.toBe(7)
  expect(openContainer).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
})
