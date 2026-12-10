import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { expect, it, vi } from 'vitest'
import { position, systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { readChest } from './chests.js'

it('opens a nearby chest only when the bot can use its own window', async () => {
  const botPosition = new Vec3(8, 64, 0)
  const previousWindow = { id: 2 }
  let currentWindow: typeof previousWindow | null = null
  const close = vi.fn().mockResolvedValue(undefined)
  const openContainer = vi.fn().mockResolvedValue({
    close,
    containerItems: () => [{ name: 'oak_log', count: 7 }],
  })
  const bot = {
    entity: { position: botPosition },
    blockAt: () => ({ name: 'chest' }),
    get currentWindow() {
      return currentWindow
    },
    openContainer,
  }
  const ctx = {
    // The test double exposes the interaction properties read by readChest.
    bot: bot as unknown as Bot,
    clock: systemClock,
    record: vi.fn(),
    onPathError: vi.fn(),
  } satisfies BodyContext
  const chestPos = position(0, 64, 0)

  await expect(readChest(ctx, chestPos, /^oak_log$/)).resolves.toBe(0)
  expect(openContainer).not.toHaveBeenCalled()

  botPosition.x = 2
  currentWindow = previousWindow
  await expect(readChest(ctx, chestPos, /^oak_log$/)).resolves.toBe(0)
  expect(openContainer).not.toHaveBeenCalled()
  expect(bot.currentWindow).toBe(previousWindow)

  currentWindow = null
  await expect(readChest(ctx, chestPos, /^oak_log$/)).resolves.toBe(7)
  expect(openContainer).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
})

it('reads the nearest chest a few blocks from the named spot when none stands on it (A7)', async () => {
  const openContainer = vi.fn().mockResolvedValue({
    close: vi.fn().mockResolvedValue(undefined),
    containerItems: () => [{ name: 'cobblestone', count: 33 }],
  })
  const bot = {
    entity: { position: new Vec3(5, 64, 0) },
    blockAt: (p: Vec3) => ({ name: p.x === 6 ? 'chest' : 'air' }),
    findBlock: () => ({ position: new Vec3(6, 64, 0) }),
    currentWindow: null,
    openContainer,
  }
  const ctx = {
    bot: bot as unknown as Bot,
    clock: systemClock,
    record: vi.fn(),
    onPathError: vi.fn(),
  } satisfies BodyContext
  await expect(readChest(ctx, position(0, 64, 0), /^cobblestone$/)).resolves.toBe(33)
  expect(openContainer).toHaveBeenCalledWith({ name: 'chest' })
})
