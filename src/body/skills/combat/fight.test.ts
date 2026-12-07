import { EventEmitter } from 'node:events'
import minecraftData from 'minecraft-data'
import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import type { BodyContext } from '../../context.js'
import { fight } from './index.js'

const TARGET_ID = 17
const FIGHT_DEADLINE_MS = 12_000
const OTHER_DEATH_MS = FIGHT_DEADLINE_MS - 50
const TARGET_DEATH_MS = FIGHT_DEADLINE_MS - 10

function fixture(distance = 2) {
  const target = { id: TARGET_ID, isValid: true, height: 2, position: new Vec3(distance, 64, 0) }
  const entities: Record<number, typeof target> = { [TARGET_ID]: target }
  let time = 0
  const stages: string[] = []
  let goal: unknown = null
  const originalMovements = { canDig: true }
  let movements: unknown = originalMovements
  const pathfinder = {
    get goal() {
      return goal
    },
    get movements() {
      return movements
    },
    setGoal: vi.fn<(next: unknown, dynamic?: boolean) => void>((next) => {
      goal = next
    }),
    setMovements: vi.fn((next: unknown) => {
      movements = next
    }),
  }
  const blockAt = vi.fn<(pos: Vec3) => { name: string }>(() => ({ name: 'stone' }))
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
    lookAt: vi.fn<(target: Vec3, force?: boolean) => Promise<void>>().mockResolvedValue(undefined),
    blockAt,
    pathfinder,
    registry: minecraftData('1.21.4'),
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
  return { ctx, bot, stages, sleep, target, originalMovements }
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

  it('finishes shield recovery on exact death before the caller deadline', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, bot, target } = fixture()
      const started = Date.now()
      const clock = {
        now: () => Date.now() - started,
        sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
      }
      const caller = new AbortController()
      setTimeout(() => {
        caller.abort()
      }, FIGHT_DEADLINE_MS)
      const pending = fight.run({ ...ctx, clock }, { id: TARGET_ID }, caller.signal)
      setTimeout(() => {
        bot.emit('entityDead', { ...target, id: TARGET_ID + 1 })
        bot.emit('entityDead', { ...target })
      }, OTHER_DEATH_MS)
      setTimeout(() => {
        bot.emit('entityDead', target)
      }, TARGET_DEATH_MS)

      await vi.advanceTimersByTimeAsync(OTHER_DEATH_MS)
      const raises = bot.activateItem.mock.calls.length
      expect(bot.deactivateItem).toHaveBeenCalledTimes(raises - 1)
      await vi.advanceTimersByTimeAsync(FIGHT_DEADLINE_MS - OTHER_DEATH_MS)
      await expect(pending).resolves.toMatchObject({ ok: true, took: TARGET_DEATH_MS })
      expect(bot.deactivateItem).toHaveBeenCalledTimes(raises)
      expect(bot.listenerCount('entityDead')).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('releases the shield and returns caller cancellation when exact death arrives in the same turn', async () => {
    const { ctx, bot, target, sleep } = fixture()
    const caller = new AbortController()
    sleep.mockImplementationOnce(() => {
      bot.emit('entityDead', target)
      caller.abort()
      return Promise.resolve()
    })

    await expect(fight.run(ctx, { id: TARGET_ID }, caller.signal)).resolves.toMatchObject({
      ok: false,
      code: 'CANCELLED',
    })
    expect(bot.attack).toHaveBeenCalledOnce()
    expect(bot.deactivateItem).toHaveBeenCalledOnce()
    expect(bot.listenerCount('entityDead')).toBe(0)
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

  it('pursues only the selected moving target and swings after reaching it', async () => {
    const test = fixture(5)
    test.bot.entities[TARGET_ID + 1] = { ...test.target, id: TARGET_ID + 1, position: new Vec3(1, 64, 0) }
    const { ctx, bot, target, sleep, originalMovements } = test
    sleep.mockImplementationOnce(() => {
      expect(bot.attack).not.toHaveBeenCalled()
      expect(bot.pathfinder.goal).toMatchObject({ entity: target })
      expect(bot.pathfinder.movements).toMatchObject({ canDig: false, allowParkour: false })
      target.position.x += 1
      bot.entity.position.x = target.position.x - 2
      return Promise.resolve()
    })
    bot.attack.mockImplementationOnce(() => {
      bot.emit('entityDead', target)
    })

    await expect(fight.run(ctx, { id: TARGET_ID }, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
      out: { swings: 1 },
    })
    expect(bot.attack).toHaveBeenCalledExactlyOnceWith(target)
    expect(bot.pathfinder.setGoal).toHaveBeenLastCalledWith(null)
    expect(bot.pathfinder.movements).toBe(originalMovements)
  })

  it('uses the shield on dry footing until a target on dangerous terrain enters reach', async () => {
    const { ctx, bot, stages, sleep, target } = fixture(5)
    bot.blockAt.mockImplementation((p) => ({ name: p.x >= 4 ? 'water' : 'stone' }))
    sleep.mockImplementationOnce(() => {
      expect(bot.pathfinder.setGoal).not.toHaveBeenCalled()
      expect(stages).toEqual(['raise shield'])
      target.position.x = 2
      return Promise.resolve()
    })
    bot.attack.mockImplementationOnce(() => {
      stages.push('attack')
      bot.emit('entityDead', target)
    })
    await expect(fight.run(ctx, { id: TARGET_ID }, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
      out: { swings: 1 },
    })
    expect(stages).toEqual(['raise shield', 'lower shield', 'attack'])
    expect(bot.attack).toHaveBeenCalledExactlyOnceWith(target)
    expect(bot.lookAt).toHaveBeenNthCalledWith(1, expect.any(Vec3), true)
    expect(bot.lookAt).toHaveBeenNthCalledWith(2, expect.any(Vec3), true)
  })

  it('does not stay to guard when its own footing is hazardous', async () => {
    const { ctx, bot } = fixture(5)
    bot.blockAt.mockImplementation((p) => ({ name: p.x === 0 ? 'water' : 'stone' }))
    await expect(fight.run(ctx, { id: TARGET_ID }, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
    expect(bot.activateItem).not.toHaveBeenCalled()
    expect(bot.pathfinder.setGoal).not.toHaveBeenCalled()
  })

  it('approaches within reach on dry footing when the selected target remains in water', async () => {
    const { ctx, bot, sleep, target } = fixture(5)
    bot.blockAt.mockImplementation((p) => ({ name: p.x >= 4 ? 'water' : 'stone' }))
    const wait = sleep.getMockImplementation()
    sleep.mockImplementation((ms) => {
      if (bot.pathfinder.goal !== null) bot.entity.position.x = 2.5
      return wait?.(ms) ?? Promise.resolve()
    })
    bot.attack.mockImplementationOnce(() => {
      bot.emit('entityDead', target)
    })
    await expect(fight.run(ctx, { id: TARGET_ID }, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
      out: { swings: 1 },
    })
    expect(bot.pathfinder.setGoal).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ entity: target, rangeSq: 4 }),
      true,
    )
    expect(bot.entity.position.x).toBe(2.5)
  })

  it('releases the guarded stance on cancellation', async () => {
    const { ctx, bot, sleep } = fixture(5)
    bot.blockAt.mockImplementation((p) => ({ name: p.x >= 4 ? 'water' : 'stone' }))
    let guarding: () => void = () => undefined
    const started = new Promise<void>((resolve) => {
      guarding = resolve
    })
    sleep.mockImplementationOnce(() => {
      guarding()
      return new Promise<void>(() => undefined)
    })
    const caller = new AbortController()
    const attempt = fight.run(ctx, { id: TARGET_ID }, caller.signal)
    try {
      await Promise.race([started, attempt])
      expect(bot.activateItem).toHaveBeenCalledExactlyOnceWith(true)
    } finally {
      caller.abort()
    }
    await expect(attempt).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(bot.deactivateItem).toHaveBeenCalledOnce()
  })

  it.each([{ replaced: false }, { replaced: true }])(
    'clears only its own goal on abort (replaced: $replaced)',
    async ({ replaced }) => {
      const { ctx, bot, sleep } = fixture(5)
      let releaseSleep: () => void = () => undefined
      sleep.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            releaseSleep = resolve
          }),
      )
      const controller = new AbortController()
      const result = fight.run(ctx, { id: TARGET_ID }, controller.signal)
      const next = { name: 'a later goal' }
      try {
        expect(bot.pathfinder.setGoal).toHaveBeenCalledOnce()
        if (replaced) bot.pathfinder.setGoal(next)
        controller.abort()
        await expect(result).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
        expect(bot.pathfinder.goal).toBe(replaced ? next : null)
        expect(bot.pathfinder.setGoal).toHaveBeenLastCalledWith(replaced ? next : null)
        expect(bot.listenerCount('path_update')).toBe(0)
        expect(bot.attack).not.toHaveBeenCalled()
      } finally {
        controller.abort()
        releaseSleep()
      }
    },
  )

  it('clears its own stalled goal and reports a bounded pursuit timeout', async () => {
    const { ctx, bot } = fixture(5)
    await expect(fight.run(ctx, { id: TARGET_ID }, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'TIMEOUT',
    })
    expect(bot.pathfinder.setGoal).toHaveBeenLastCalledWith(null)
    expect(bot.attack).not.toHaveBeenCalled()
  })

  it('enforces a pursuit deadline even if the clock wait never responds', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, bot, sleep } = fixture(5)
      sleep.mockImplementationOnce(() => new Promise<void>(() => undefined))
      const pending = fight.run(ctx, { id: TARGET_ID }, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(5_000)
      await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
      expect(bot.pathfinder.goal).toBeNull()
      expect(bot.listenerCount('path_update')).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not pursue the selected target into hazardous terrain', async () => {
    const { ctx, bot } = fixture(5)
    bot.blockAt.mockImplementation((pos) => ({ name: pos.x >= 5 ? 'lava' : 'stone' }))
    await expect(fight.run(ctx, { id: TARGET_ID }, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
    expect(bot.pathfinder.setGoal).not.toHaveBeenCalled()
    expect(bot.attack).not.toHaveBeenCalled()
  })

  it('does not swing without a path or with a non-sword equipped', async () => {
    const far = fixture(5)
    const setGoal = far.bot.pathfinder.setGoal.getMockImplementation()
    far.bot.pathfinder.setGoal.mockImplementationOnce((goal, dynamic) => {
      setGoal?.(goal, dynamic)
      far.bot.emit('path_update', { status: 'noPath' })
    })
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
