import { EventEmitter } from 'node:events'
import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import type { BodyContext } from '../../context.js'
import { fight } from './index.js'

const TARGET_ID = 17

function fixture(distance = 2) {
  const target = { id: TARGET_ID, isValid: true, height: 2, position: new Vec3(distance, 64, 0) }
  const entities: Record<number, typeof target> = { [TARGET_ID]: target }
  let time = 0
  const stages: string[] = []
  const sleep = vi.fn((ms: number) => {
    time += ms
    return Promise.resolve()
  })
  const bot = Object.assign(new EventEmitter(), {
    entities,
    entity: { position: new Vec3(0, 64, 0) },
    heldItem: { name: 'iron_sword' },
    inventory: { slots: [{ name: 'shield' }] },
    getEquipmentDestSlot: () => 0,
    lookAt: () => Promise.resolve(),
    attack: vi.fn(() => {
      stages.push('attack')
    }),
    activateItem: vi.fn((offHand: boolean) => {
      stages.push(offHand ? 'raise shield' : 'use main hand')
    }),
    deactivateItem: vi.fn(() => {
      stages.push('lower shield')
    }),
  })
  const ctx: BodyContext = {
    // The test double exposes the Minecraft interactions the skill uses.
    bot: bot as unknown as Bot,
    clock: { now: () => time, sleep },
    record: (kind, data) => ({ ...data, kind, t: time }),
    onPathError: vi.fn(),
  }
  return { ctx, bot, stages, sleep, target }
}

describe('fight', () => {
  it('lowers the shield between swings and confirms death of the selected target', async () => {
    const { ctx, bot, target, stages, sleep } = fixture()
    bot.attack
      .mockImplementationOnce(() => {
        stages.push('attack')
        bot.emit('entityDead', { ...target, id: TARGET_ID + 1 })
      })
      .mockImplementationOnce(() => {
        stages.push('attack')
        bot.emit('entityDead', target)
      })

    await expect(fight.run(ctx, { id: TARGET_ID }, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
      out: { swings: 2 },
    })
    expect(stages).toEqual(['attack', 'raise shield', 'lower shield', 'attack'])
    expect(sleep).toHaveBeenCalledWith(700)
    expect(bot.listenerCount('entityDead')).toBe(0)
  })

  it('releases a raised shield on cancellation before the next swing', async () => {
    const { ctx, bot, sleep } = fixture()
    let enterCooldown: (() => void) | undefined
    const cooling = new Promise<void>((resolve) => {
      enterCooldown = resolve
    })
    let endCooldown: (() => void) | undefined
    sleep.mockImplementationOnce(() => {
      enterCooldown?.()
      return new Promise<void>((resolve) => {
        endCooldown = resolve
      })
    })
    const controller = new AbortController()
    const result = fight.run(ctx, { id: TARGET_ID }, controller.signal)
    await cooling
    try {
      controller.abort()
      await expect(result).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
      expect(bot.attack).toHaveBeenCalledOnce()
      expect(bot.deactivateItem).toHaveBeenCalledOnce()
      expect(bot.listenerCount('entityDead')).toBe(0)
    } finally {
      endCooldown?.()
    }
  })

  it('does not count a target that leaves view as a kill', async () => {
    const { ctx, bot, target } = fixture()
    bot.attack.mockImplementationOnce(() => {
      target.isValid = false
    })
    await expect(fight.run(ctx, { id: TARGET_ID }, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'TARGET_GONE',
    })
  })

  it('does not swing at an out-of-reach target or with a non-sword equipped', async () => {
    const far = fixture(5)
    const unarmed = fixture()
    unarmed.bot.heldItem.name = 'bread'
    const signal = new AbortController().signal

    await expect(fight.run(far.ctx, { id: TARGET_ID }, signal)).resolves.toMatchObject({
      ok: false,
      code: 'NO_PATH',
    })
    await expect(fight.run(unarmed.ctx, { id: TARGET_ID }, signal)).resolves.toMatchObject({
      ok: false,
      code: 'NO_TOOL',
    })
    expect(far.bot.attack).not.toHaveBeenCalled()
    expect(unarmed.bot.attack).not.toHaveBeenCalled()
  })
})
