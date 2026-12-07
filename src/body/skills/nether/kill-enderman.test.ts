import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import { succeeded } from '../../../contracts/index.js'
import { createCoveredEndermanProvocation } from './enderman-provocation.js'
import { createStationaryEndermanStrike, killEnderman, type KillEndermanContext } from './kill-enderman.js'

const ID = 19
const args = { endermanId: ID }
const CUBE = [[0, 0, 0, 1, 1, 1]]
const SLAB = [[0, 0, 0, 1, 0.5, 1]]

function context() {
  const target = { id: ID, name: 'enderman', isValid: true, height: 2.9, position: new Vec3(2.9, 64, 0.5) }
  const blocks = new Map<string, { name: string; shapes: number[][] }>()
  const at = (pos: Vec3) => pos.floored().toString()
  const solid = { name: 'smooth_stone', shapes: CUBE }
  for (let x = -1; x <= 1; x += 1) {
    for (let z = -1; z <= 1; z += 1) blocks.set(at(new Vec3(x, 66, z)), solid)
  }
  blocks.set(at(new Vec3(0, 63, 0)), solid)
  const bot = Object.assign(new EventEmitter(), {
    entity: { id: 2, position: new Vec3(0.5, 64, 0.5), eyeHeight: 1.62, onGround: true, yaw: 0 },
    entities: { [ID]: target },
    _client: new EventEmitter(),
    game: { dimension: 'the_nether' },
    blockAt: (pos: Vec3) => blocks.get(at(pos)) ?? { name: 'air', shapes: [] },
    world: { raycast: vi.fn().mockReturnValue(null) },
  })
  const strike = vi.fn<KillEndermanContext['strike']>().mockResolvedValue(succeeded({ struck: true }, 0))
  const ctx = {
    // These are the Mineflayer fields, block shapes and events used by the stationary skill.
    bot: bot as unknown as KillEndermanContext['bot'],
    clock: { now: () => Date.now() },
    strike,
  } satisfies KillEndermanContext
  return { ctx, target, bot, blocks, at, strike }
}

describe('kill_enderman', () => {
  it('uses a lower-body ray then confirms only the exact selected death', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, target, bot, strike } = context()
      strike.mockImplementationOnce(() => {
        bot.emit('entityDead', { ...target })
        return Promise.resolve(succeeded({ struck: true }, 0))
      })
      strike.mockImplementationOnce(() => {
        bot.emit('entityDead', target)
        return Promise.resolve(succeeded({ struck: true }, 0))
      })
      const pending = killEnderman.run(ctx, args, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(2000)

      await expect(pending).resolves.toMatchObject({
        ok: true,
        out: { endermanId: ID, position: { x: 2.9, y: 64, z: 0.5 } },
      })
      expect(strike).toHaveBeenCalledTimes(2)
      expect(strike.mock.calls.every(([selected]) => selected === target)).toBe(true)
      const lower: unknown = bot.world.raycast.mock.calls[0]?.[1]
      expect(lower).toBeInstanceOf(Vec3)
      if (lower instanceof Vec3) expect(lower.y).toBeLessThan(0)
      expect(bot.listenerCount('entityDead')).toBe(0)
      expect(bot.listenerCount('move')).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('recovers a pearl observed at the selected death and verifies its pickup', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, target, bot, strike } = context()
      const drop = {
        id: 27,
        name: 'item',
        isValid: true,
        position: new Vec3(2.5, 64, 0.5),
        getDroppedItem: () => ({ name: 'ender_pearl', count: 1 }),
      }
      strike.mockImplementationOnce(() => {
        bot.emit('entityDead', target)
        Object.assign(bot.entities, { [drop.id]: drop })
        bot.emit('itemDrop', drop)
        return Promise.resolve(succeeded({ struck: true }, 0))
      })
      const moveTo = vi.fn(() => {
        bot._client.emit('collect', { collectedEntityId: drop.id, collectorEntityId: 7, pickupItemCount: 1 })
        bot._client.emit('collect', { collectedEntityId: drop.id, collectorEntityId: 2, pickupItemCount: 1 })
        return Promise.resolve(true)
      })
      const stop = vi.fn()
      const pending = killEnderman.run(
        { ...ctx, pearlRecovery: { moveTo, stop } },
        args,
        new AbortController().signal,
      )
      await vi.advanceTimersByTimeAsync(3000)
      await expect(pending).resolves.toMatchObject({
        ok: true,
        out: { endermanId: ID, loot: { observedPearls: 1, recoveredPearls: 1 } },
      })
      expect(moveTo).toHaveBeenCalledExactlyOnceWith({ x: 2.5, y: 64, z: 0.5 }, expect.any(AbortSignal))
      expect(stop).toHaveBeenCalledOnce()
      expect(bot.listenerCount('itemDrop')).toBe(0)
      expect(bot._client.listenerCount('collect')).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['missing', 'slab', 'feet lava'])('rejects unsafe cover: %s', async (kind) => {
    const { ctx, strike, blocks, at } = context()
    if (kind === 'missing') blocks.delete(at(new Vec3(1, 66, 1)))
    if (kind === 'slab') blocks.set(at(new Vec3(0, 66, 0)), { name: 'stone_slab', shapes: SLAB })
    if (kind === 'feet lava') blocks.set(at(new Vec3(0, 64, 0)), { name: 'lava', shapes: [] })

    expect(killEnderman.preconditions(ctx, args)).toContainEqual({ need: 'verified two-block cover' })
    await expect(killEnderman.run(ctx, args, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
    expect(strike).not.toHaveBeenCalled()
  })

  it('waits from cover while the selected enderman teleports outside melee reach', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, bot, target, strike } = context()
      target.position.x = 8
      strike.mockImplementationOnce(() => {
        bot.emit('entityDead', target)
        return Promise.resolve(succeeded({ struck: true }, 0))
      })
      const pending = killEnderman.run(ctx, args, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(1200)
      expect(strike).not.toHaveBeenCalled()

      target.position.x = 2.9
      await vi.advanceTimersByTimeAsync(300)

      await expect(pending).resolves.toMatchObject({ ok: true })
      expect(strike).toHaveBeenCalledOnce()
      expect(bot.entity.position).toEqual(new Vec3(0.5, 64, 0.5))
    } finally {
      vi.useRealTimers()
    }
  })

  it('provokes the selected enderman from cover when its eyes have a clear, exclusive sightline', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, target, bot, strike } = context()
      target.position.x = 8.5
      const other = { ...target, id: 20, position: new Vec3(8.5, 64, 0.6) }
      Object.assign(bot.entities, { [other.id]: other })
      const liveBot = Object.assign(bot, {
        lookAt: vi.fn().mockResolvedValue(undefined),
        look: vi.fn().mockResolvedValue(undefined),
      })
      const provoke = createCoveredEndermanProvocation(
        liveBot as unknown as Parameters<typeof createCoveredEndermanProvocation>[0],
      )
      strike.mockImplementationOnce(() => {
        bot.emit('entityDead', target)
        return Promise.resolve(succeeded({ struck: true }, 0))
      })
      const pending = killEnderman.run({ ...ctx, provoke }, args, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(150)
      expect(liveBot.lookAt).not.toHaveBeenCalled()

      other.position.z = 5.5
      bot.world.raycast.mockReturnValue({})
      await vi.advanceTimersByTimeAsync(150)
      expect(liveBot.lookAt).not.toHaveBeenCalled()

      bot.world.raycast.mockReturnValue(null)
      await vi.advanceTimersByTimeAsync(200)
      expect(liveBot.lookAt).toHaveBeenLastCalledWith(new Vec3(8.5, 66.55, 0.5), true)
      expect(liveBot.look).not.toHaveBeenCalled()

      other.position.z = 0.6
      bot.emit('entityMoved', other)
      expect(liveBot.look).toHaveBeenCalledWith(0, -Math.PI / 2, true)
      other.position.z = 5.5
      await vi.advanceTimersByTimeAsync(700)
      expect(liveBot.look).toHaveBeenCalledTimes(2)
      expect(strike).not.toHaveBeenCalled()

      target.position.x = 2.9
      await vi.advanceTimersByTimeAsync(150)
      await expect(pending).resolves.toMatchObject({ ok: true, out: { endermanId: ID } })
      expect(strike).toHaveBeenCalledWith(target, expect.any(AbortSignal))
      expect(bot.listenerCount('physicsTick')).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves an occluded enderman alone while waiting for a visible lower body', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, bot, target, strike } = context()
      bot.world.raycast.mockReturnValue({})
      strike.mockImplementationOnce(() => {
        bot.emit('entityDead', target)
        return Promise.resolve(succeeded({ struck: true }, 0))
      })
      const pending = killEnderman.run(ctx, args, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(1200)
      expect(strike).not.toHaveBeenCalled()

      bot.world.raycast.mockReturnValue(null)
      await vi.advanceTimersByTimeAsync(300)

      await expect(pending).resolves.toMatchObject({ ok: true })
      expect(strike).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports the selected enderman leaving without treating the unload as death', async () => {
    const { ctx, target, bot, strike } = context()
    strike.mockImplementationOnce(() => {
      bot.emit('entityGone', target)
      return Promise.resolve(succeeded({ struck: true }, 0))
    })

    await expect(killEnderman.run(ctx, args, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'TARGET_GONE',
    })
    expect(bot.listenerCount('entityGone')).toBe(0)
  })

  it.each(['move', 'blockUpdate'] as const)(
    'cancels the owned strike when observed %s invalidates the stance',
    async (event) => {
      const { ctx, bot, strike, blocks, at } = context()
      strike.mockImplementationOnce(() => new Promise(() => undefined))
      const pending = killEnderman.run(ctx, args, new AbortController().signal)
      await vi.waitFor(() => {
        expect(strike).toHaveBeenCalledOnce()
      })

      if (event === 'move') {
        bot.entity.position.x = 1.3
        bot.emit('move')
      } else {
        const roof = new Vec3(0, 66, 0)
        blocks.delete(at(roof))
        bot.emit('blockUpdate', { position: roof }, { position: roof })
      }

      await expect(pending).resolves.toMatchObject({ ok: false, code: 'DANGER' })
      expect(strike.mock.calls[0]?.[1].aborted).toBe(true)
      expect(bot.listenerCount(event)).toBe(0)
    },
  )

  it('reports a caller cancellation and releases observation listeners', async () => {
    const { ctx, bot, strike } = context()
    const controller = new AbortController()
    strike.mockImplementationOnce(() => new Promise(() => undefined))
    const pending = killEnderman.run(ctx, args, controller.signal)
    await vi.waitFor(() => {
      expect(strike).toHaveBeenCalledOnce()
    })

    controller.abort()

    await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(strike.mock.calls[0]?.[1].aborted).toBe(true)
    expect(bot.listenerCount('blockUpdate')).toBe(0)
  })

  it('has a bounded lifetime even with an unresponsive strike', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, bot, strike } = context()
      strike.mockImplementationOnce(() => new Promise(() => undefined))
      const pending = killEnderman.run(ctx, args, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(30_000)

      await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
      expect(strike.mock.calls[0]?.[1].aborted).toBe(true)
      expect(bot.listenerCount('death')).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('stationary enderman strike', () => {
  it('uses exactly one attack with a held sword and rejects an empty hand', async () => {
    const { target } = context()
    type FixtureBot = Parameters<typeof createStationaryEndermanStrike>[0]
    const attack = vi.fn()
    const fixture = { heldItem: { name: 'iron_sword' }, attack }
    // The adapter uses only the held item's name and Mineflayer's attack method.
    const strike = createStationaryEndermanStrike(fixture as unknown as FixtureBot)
    // The target fixture models the selected entity passed to attack.
    const selected = target as unknown as Parameters<typeof strike>[0]
    await expect(strike(selected, new AbortController().signal)).resolves.toMatchObject({ ok: true })
    expect(attack).toHaveBeenCalledExactlyOnceWith(selected)

    fixture.heldItem.name = 'bread'
    await expect(strike(selected, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'NO_TOOL',
    })
    expect(attack).toHaveBeenCalledOnce()
  })
})
