import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import { failed, succeeded } from '../../../contracts/index.js'
import { killBlaze, type KillBlazeContext } from './kill-blaze.js'

const TARGET_ID = 17
const BOT_ID = 4
const DROP_ID = 42

function context(range = 10) {
  const target = {
    id: TARGET_ID,
    name: 'blaze',
    isValid: true,
    height: 1.8,
    position: new Vec3(0, 64, range),
  }
  const emitter = new EventEmitter()
  const client = new EventEmitter()
  const bot = Object.assign(emitter, {
    entity: { id: BOT_ID, position: new Vec3(0, 64, 0), eyeHeight: 1.62 },
    _client: client,
    game: { dimension: 'the_nether' },
    entities: { [TARGET_ID]: target },
    world: { raycast: vi.fn().mockReturnValue(null) },
  })
  const shoot = vi
    .fn<KillBlazeContext['combat']['shoot']>()
    .mockResolvedValue(succeeded({ released: true }, 0))
  const fight = vi.fn<KillBlazeContext['combat']['fight']>().mockResolvedValue(succeeded({ swings: 1 }, 0))
  const defend = vi.fn<NonNullable<KillBlazeContext['combat']['defend']>>().mockResolvedValue(undefined)
  const ctx = {
    // The local EventEmitter and raycast are the Mineflayer surface exercised in these tests.
    bot: bot as unknown as KillBlazeContext['bot'],
    combat: { shoot, fight, defend },
    clock: { now: () => 10 },
  } satisfies KillBlazeContext
  return { ctx, target, bot, client, shoot, fight, defend }
}

const args = { blazeId: TARGET_ID }

describe('kill_blaze', () => {
  it('uses the selected blaze ID, then defends during the wait for confirmed arrow impact', async () => {
    const { ctx, target, bot, shoot, fight, defend } = context()
    const order: string[] = []
    shoot.mockImplementationOnce(() => {
      order.push('shoot')
      return Promise.resolve(succeeded({ released: true }, 0))
    })
    defend.mockImplementationOnce(() => {
      order.push('defend')
      bot.emit('entityDead', target)
      return Promise.resolve()
    })

    const result = await killBlaze.run(ctx, args, new AbortController().signal)

    expect(result).toEqual({ ok: true, out: { blazeId: TARGET_ID }, took: 0 })
    expect(shoot).toHaveBeenCalledExactlyOnceWith(TARGET_ID, expect.any(AbortSignal))
    expect(defend).toHaveBeenCalledExactlyOnceWith(TARGET_ID, expect.any(Number), expect.any(AbortSignal))
    expect(fight).not.toHaveBeenCalled()
    expect(order).toEqual(['shoot', 'defend'])
    expect(bot.listenerCount('entityDead')).toBe(0)
    expect(bot.listenerCount('entityGone')).toBe(0)
  })

  it('chooses the close melee seam and confirms the same living entity, even when death arrives before the seam returns', async () => {
    const { ctx, bot, target, shoot, fight, defend } = context(2)
    fight.mockImplementationOnce(() => {
      bot.emit('entityDead', target)
      return Promise.resolve(succeeded({ swings: 1 }, 0))
    })

    await expect(killBlaze.run(ctx, args, new AbortController().signal)).resolves.toMatchObject({ ok: true })
    expect(fight).toHaveBeenCalledExactlyOnceWith(TARGET_ID, expect.any(AbortSignal))
    expect(shoot).not.toHaveBeenCalled()
    expect(defend).not.toHaveBeenCalled()
  })

  it('ignores a different death signal and reports unload without claiming a kill', async () => {
    const { ctx, target, bot, shoot, defend } = context()
    shoot.mockImplementationOnce(() => {
      bot.emit('entityDead', { ...target, id: TARGET_ID + 1 })
      return Promise.resolve(succeeded({ released: true }, 0))
    })
    defend.mockImplementationOnce(() => {
      bot.emit('entityGone', target)
      return Promise.resolve()
    })

    await expect(killBlaze.run(ctx, args, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'TARGET_GONE',
    })
    expect(shoot).toHaveBeenCalledOnce()
  })

  it('does not attack a different entity after the selected ID has been replaced', async () => {
    const { ctx, target, bot, shoot } = context()
    shoot.mockImplementationOnce(() => {
      const replacement = { ...target }
      bot.entities[TARGET_ID] = replacement
      bot.emit('entityDead', replacement)
      return Promise.resolve(succeeded({ released: true }, 0))
    })

    await expect(killBlaze.run(ctx, args, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'TARGET_GONE',
    })
    expect(shoot).toHaveBeenCalledOnce()
  })

  it('rejects a selected blaze behind a block without drawing the bow', async () => {
    const { ctx, bot, shoot, fight } = context()
    bot.world.raycast.mockReturnValue({})

    await expect(killBlaze.run(ctx, args, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'NO_PATH',
    })
    expect(shoot).not.toHaveBeenCalled()
    expect(fight).not.toHaveBeenCalled()
  })

  it('rejects absent targets and targets that are not blazes', async () => {
    const { ctx, target, shoot, fight } = context()
    target.name = 'zombified_piglin'

    expect(killBlaze.preconditions(ctx, args)).toEqual([{ need: 'selected nearby blaze' }])
    await expect(killBlaze.run(ctx, args, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'TARGET_GONE',
    })
    await expect(killBlaze.run(ctx, { blazeId: 99 }, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'TARGET_GONE',
    })
    expect(shoot).not.toHaveBeenCalled()
    expect(fight).not.toHaveBeenCalled()
  })

  it('preserves ranged gear failures without attempting distant sword pursuit', async () => {
    const { ctx, shoot, fight } = context()
    shoot.mockResolvedValue(failed('NO_MATERIAL', 'An arrow is required', 0))

    await expect(killBlaze.run(ctx, args, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'NO_MATERIAL',
      detail: 'An arrow is required',
    })
    expect(fight).not.toHaveBeenCalled()
  })

  it('does not treat a successful melee adapter return as evidence of death', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, fight } = context(2)
      const pending = killBlaze.run(ctx, args, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(35_000)

      await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
      expect(fight).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports the bot dying and cancels the active melee action', async () => {
    const { ctx, bot, fight } = context(2)
    fight.mockImplementationOnce(() => {
      bot.emit('death')
      return Promise.resolve(succeeded({ swings: 1 }, 0))
    })

    await expect(killBlaze.run(ctx, args, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
    expect(fight.mock.calls[0]?.[1].aborted).toBe(true)
    expect(bot.listenerCount('death')).toBe(0)
  })

  it('forwards cancellation even when the ranged action has not settled', async () => {
    const { ctx, bot, shoot } = context()
    shoot.mockImplementationOnce(() => new Promise(() => undefined))
    const controller = new AbortController()
    const pending = killBlaze.run(ctx, args, controller.signal)
    await vi.waitFor(() => {
      expect(shoot).toHaveBeenCalledOnce()
    })

    controller.abort()

    await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(shoot.mock.calls[0]?.[1].aborted).toBe(true)
    expect(bot.listenerCount('entityDead')).toBe(0)
  })

  it('waits for the owned defense to release its controls on cancellation', async () => {
    const { ctx, defend } = context()
    let released = false
    defend.mockImplementationOnce(
      (_id, _duration, signal) =>
        new Promise((resolve) => {
          signal.addEventListener(
            'abort',
            () => {
              setTimeout(() => {
                released = true
                resolve()
              }, 20)
            },
            { once: true },
          )
        }),
    )
    const controller = new AbortController()
    const pending = killBlaze.run(ctx, args, controller.signal)
    await vi.waitFor(() => {
      expect(defend).toHaveBeenCalledOnce()
    })

    controller.abort()

    await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(released).toBe(true)
  })

  it('stops at four released arrows when no matching death occurs', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, shoot } = context()
      const pending = killBlaze.run(ctx, args, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(35_000)

      await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
      expect(shoot).toHaveBeenCalledTimes(4)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('bounds unresponsive ranged combat without leaving listeners or timers', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, bot, shoot } = context()
      shoot.mockImplementationOnce(() => new Promise(() => undefined))
      const pending = killBlaze.run(ctx, args, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(35_000)

      await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
      expect(shoot.mock.calls[0]?.[1].aborted).toBe(true)
      expect(bot.listenerCount('entityDead')).toBe(0)
      expect(bot.listenerCount('entityGone')).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

function rodDrop(id: number, position: Vec3, count = 1) {
  return { id, name: 'item', isValid: true, position, getDroppedItem: () => ({ name: 'blaze_rod', count }) }
}

function collectPacket(collector: number, drop: number, count: number) {
  return { collectorEntityId: collector, collectedEntityId: drop, pickupItemCount: count }
}

describe('kill_blaze rod recovery', () => {
  it('retries an unreachable drop from a neighboring cell and counts only this bot’s accepted pickup', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, target, bot, client, fight } = context(2)
      const rod = rodDrop(DROP_ID, target.position.offset(0.9, 0, 0.5), 2)
      fight.mockImplementationOnce(() => {
        Object.assign(bot.entities, { [rod.id]: rod })
        bot.emit('itemDrop', rod)
        bot.emit('entityDead', target)
        return Promise.resolve(succeeded({ swings: 1 }, 0))
      })
      const movement = {
        moveTo: vi
          .fn<NonNullable<KillBlazeContext['rodRecovery']>['moveTo']>(() => {
            client.emit('collect', collectPacket(BOT_ID + 1, rod.id, 2))
            client.emit('collect', collectPacket(BOT_ID, rod.id, 1))
            return Promise.resolve(true)
          })
          .mockResolvedValueOnce(false),
        stop: vi.fn(),
      }
      const pending = killBlaze.run({ ...ctx, rodRecovery: movement }, args, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(40_000)

      await expect(pending).resolves.toMatchObject({
        ok: true,
        out: { blazeId: TARGET_ID, loot: { observedRods: 2, recoveredRods: 1 } },
      })
      expect(movement.moveTo).toHaveBeenNthCalledWith(1, { x: 0.9, y: 64, z: 2.5 }, expect.any(AbortSignal))
      expect(movement.moveTo).toHaveBeenNthCalledWith(2, { x: 1, y: 64, z: 2 }, expect.any(AbortSignal))
      expect(movement.moveTo).toHaveBeenCalledTimes(2)
      expect(movement.stop).toHaveBeenCalledTimes(2)
      expect(bot.listenerCount('itemDrop')).toBe(0)
      expect(client.listenerCount('collect')).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('treats a genuine no-drop kill as success and ignores unrelated or pre-existing rods', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, target, bot, client, fight } = context(2)
      const old = rodDrop(DROP_ID, target.position.clone())
      const elsewhere = rodDrop(DROP_ID + 1, target.position.offset(10, 0, 0))
      Object.assign(bot.entities, { [old.id]: old })
      fight.mockImplementationOnce(() => {
        bot.emit('entityDead', target)
        Object.assign(bot.entities, { [elsewhere.id]: elsewhere })
        bot.emit('itemDrop', old)
        bot.emit('itemDrop', elsewhere)
        client.emit('collect', collectPacket(BOT_ID, old.id, 1))
        client.emit('collect', collectPacket(BOT_ID, elsewhere.id, 1))
        return Promise.resolve(succeeded({ swings: 1 }, 0))
      })
      const movement = { moveTo: vi.fn().mockResolvedValue(true), stop: vi.fn() }
      const pending = killBlaze.run({ ...ctx, rodRecovery: movement }, args, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(40_000)

      await expect(pending).resolves.toMatchObject({
        ok: true,
        out: { loot: { observedRods: 0, recoveredRods: 0 } },
      })
      expect(movement.moveTo).not.toHaveBeenCalled()
      expect(client.listenerCount('collect')).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('bounds a stuck pickup path without inventing a recovered rod or reversing a confirmed kill', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, target, bot, client, fight } = context(2)
      const rod = rodDrop(DROP_ID, target.position.clone())
      fight.mockImplementationOnce(() => {
        bot.emit('entityDead', target)
        Object.assign(bot.entities, { [rod.id]: rod })
        bot.emit('itemDrop', rod)
        return Promise.resolve(succeeded({ swings: 1 }, 0))
      })
      const movement = {
        moveTo: vi.fn<NonNullable<KillBlazeContext['rodRecovery']>['moveTo']>(
          () => new Promise(() => undefined),
        ),
        stop: vi.fn(),
      }
      const pending = killBlaze.run({ ...ctx, rodRecovery: movement }, args, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(40_000)

      await expect(pending).resolves.toMatchObject({
        ok: true,
        out: { loot: { observedRods: 1, recoveredRods: 0 } },
      })
      expect(movement.moveTo.mock.calls[0]?.[1].aborted).toBe(true)
      expect(movement.stop).toHaveBeenCalledOnce()
      expect(client.listenerCount('collect')).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
