import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import type { Block, BodyContext } from '../../context.js'
import { sleepSkill } from './index.js'

type Bot = BodyContext['bot']

function bed(x = 2, occupied = false): Block {
  // Provide the observed block fields used by the skill; no game connection is needed.
  return {
    name: 'red_bed',
    position: new Vec3(x, 64, 0),
    getProperties: () => ({ occupied }),
  } as unknown as Block
}

function context(beds = [bed()]) {
  const events = new EventEmitter()
  const game: Pick<Bot['game'], 'dimension'> = { dimension: 'overworld' }
  const bot = Object.assign(events, {
    entity: { position: new Vec3(0, 64, 0) },
    game,
    time: { timeOfDay: 15_000 },
    isRaining: false,
    thunderState: 0,
    isSleeping: false,
    getControlState: vi.fn().mockReturnValue(false),
    isABed: (block: Block) => block.name.endsWith('_bed'),
    findBlocks: ({ matching, useExtraInfo, count = 1 }: Parameters<Bot['findBlocks']>[0]) =>
      beds
        .filter((block) => typeof matching === 'function' && matching(block))
        .filter((block) => typeof useExtraInfo !== 'function' || useExtraInfo(block))
        .slice(0, count)
        .map(({ position }) => position),
    blockAt: (position: Vec3) => beds.find((candidate) => candidate.position.equals(position)) ?? null,
    canSeeBlock: vi.fn<Bot['canSeeBlock']>().mockReturnValue(true),
    lookAt: vi.fn<Bot['lookAt']>().mockResolvedValue(undefined),
    activateBlock: vi.fn<Bot['activateBlock']>().mockResolvedValue(undefined),
    wake: vi.fn<Bot['wake']>().mockImplementation(() => {
      setSleeping(false)
      return Promise.resolve()
    }),
  })
  function setSleeping(sleeping: boolean): void {
    bot.isSleeping = sleeping
    events.emit(sleeping ? 'sleep' : 'wake')
  }
  const ctx: BodyContext = {
    // The local EventEmitter models Mineflayer's own sleep and wake notifications.
    bot: bot as unknown as Bot,
    clock: { now: () => 10, sleep: vi.fn().mockResolvedValue(undefined) },
    record: vi.fn(),
    onPathError: vi.fn(),
  }
  return { bot, ctx, setSleeping }
}

describe('sleep', () => {
  it.each(['the_nether', 'the_end'] as const)('never activates a bed in %s', async (dimension) => {
    const { bot, ctx } = context()
    bot.game.dimension = dimension

    await expect(sleepSkill.run(ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
    expect(bot.lookAt).not.toHaveBeenCalled()
    expect(bot.activateBlock).not.toHaveBeenCalled()
  })

  it('only considers an actual free bed in line of sight within three blocks', async () => {
    const hidden = bed(1)
    const occupied = bed(2, true)
    const distant = bed(4)
    const { bot, ctx } = context([hidden, occupied, distant])
    bot.canSeeBlock.mockImplementation((block) => block !== hidden)

    expect(sleepSkill.preconditions(ctx, {})).toEqual([{ need: 'nearby_bed' }])
    await expect(sleepSkill.run(ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'TARGET_GONE',
    })
    expect(bot.activateBlock).not.toHaveBeenCalled()
  })

  it('finds a visible bed even when the nearest bed is occluded', () => {
    const hidden = bed(1)
    const visible = bed(2)
    const { bot, ctx } = context([hidden, visible])
    bot.canSeeBlock.mockImplementation((block) => block !== hidden)

    expect(sleepSkill.preconditions(ctx, {})).toEqual([])
  })

  it('does not use a bed in clear daylight', async () => {
    const { bot, ctx } = context()
    bot.time.timeOfDay = 6000

    await expect(sleepSkill.run(ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
    expect(bot.activateBlock).not.toHaveBeenCalled()
  })

  it('rechecks the dimension after looking at the bed', async () => {
    const { bot, ctx } = context()
    bot.lookAt.mockImplementationOnce(() => {
      bot.game.dimension = 'the_end'
      return Promise.resolve()
    })

    await expect(sleepSkill.run(ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
    expect(bot.activateBlock).not.toHaveBeenCalled()
  })

  it('waits for the server to confirm sleep and waking', async () => {
    const available = bed()
    const { bot, ctx, setSleeping } = context([available])
    bot.activateBlock.mockImplementationOnce(() => {
      setSleeping(true)
      return Promise.resolve()
    })
    const pending = sleepSkill.run(ctx, {}, new AbortController().signal)
    const finished = vi.fn()
    const result = pending.then(finished)
    await vi.waitFor(() => {
      expect(bot.listenerCount('wake')).toBe(1)
    })
    expect(bot.activateBlock).toHaveBeenCalledExactlyOnceWith(available)
    expect(finished).not.toHaveBeenCalled()

    setSleeping(false)

    await result
    expect(finished).toHaveBeenCalledWith({ ok: true, out: { bed: { x: 2, y: 64, z: 0 } }, took: 0 })
    expect(bot.wake).not.toHaveBeenCalled()
    expect(bot.listenerCount('sleep')).toBe(0)
    expect(bot.listenerCount('wake')).toBe(0)
  })

  it('wakes and verifies the wake event on cancellation after sleeping', async () => {
    const { bot, ctx, setSleeping } = context()
    bot.wake.mockResolvedValueOnce(undefined)
    bot.activateBlock.mockImplementationOnce(() => {
      setSleeping(true)
      return Promise.resolve()
    })
    const abort = new AbortController()
    const pending = sleepSkill.run(ctx, {}, abort.signal)
    await vi.waitFor(() => {
      expect(bot.listenerCount('wake')).toBe(1)
    })

    abort.abort()
    await vi.waitFor(() => {
      expect(bot.wake).toHaveBeenCalledOnce()
    })
    setSleeping(false)

    await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(bot.isSleeping).toBe(false)
    expect(bot.listenerCount('wake')).toBe(0)
  })

  it('does not click a bed when cancelled during the final target check', async () => {
    const { bot, ctx, setSleeping } = context()
    const abort = new AbortController()
    const blockAt = bot.blockAt
    vi.spyOn(bot, 'blockAt')
      .mockImplementationOnce(blockAt)
      .mockImplementationOnce((position) => {
        abort.abort()
        return blockAt(position)
      })
    bot.activateBlock.mockImplementationOnce(() => {
      setSleeping(true)
      return Promise.resolve()
    })

    await expect(sleepSkill.run(ctx, {}, abort.signal)).resolves.toMatchObject({
      ok: false,
      code: 'CANCELLED',
    })
    expect(bot.activateBlock).not.toHaveBeenCalled()
  })

  it('cleans up when sleep arrives after cancelling an in-flight bed activation', async () => {
    const { bot, ctx, setSleeping } = context()
    const abort = new AbortController()
    const pending = sleepSkill.run(ctx, {}, abort.signal)
    await vi.waitFor(() => {
      expect(bot.activateBlock).toHaveBeenCalledOnce()
    })

    abort.abort()
    setSleeping(true)

    await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(bot.wake).toHaveBeenCalledOnce()
    expect(bot.listenerCount('sleep')).toBe(0)
    expect(bot.listenerCount('wake')).toBe(0)
  })

  it('bounds waiting for server confirmation and releases its sleep listener', async () => {
    vi.useFakeTimers()
    try {
      const { bot, ctx } = context()
      const pending = sleepSkill.run(ctx, {}, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(20_000)

      await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
      expect(bot.listenerCount('sleep')).toBe(0)
      expect(bot.wake).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('wakes when the world cannot skip the night within the wait limit', async () => {
    vi.useFakeTimers()
    try {
      const { bot, ctx, setSleeping } = context()
      bot.activateBlock.mockImplementationOnce(() => {
        setSleeping(true)
        return Promise.resolve()
      })
      const pending = sleepSkill.run(ctx, {}, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(20_000)

      await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
      expect(bot.wake).toHaveBeenCalledOnce()
      expect(bot.isSleeping).toBe(false)
      expect(bot.listenerCount('wake')).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
