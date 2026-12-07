import minecraftData from 'minecraft-data'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import type { Block, BodyContext } from '../../context.js'
import { findFortress, findFortressSkill, type FortressSearchContext } from './find-fortress.js'

type Bot = BodyContext['bot']

function block(name: string, x: number, y: number, z: number): Block {
  // The fake world provides the fields read from Mineflayer blocks during reconnaissance.
  return { name, position: new Vec3(x, y, z) } as unknown as Block
}

function brickWall(z = 4, name = 'nether_bricks'): Block[] {
  return [
    block(name, 0, 64, z),
    block(name, 1, 64, z),
    block(name, 2, 64, z),
    block(name, 0, 65, z),
    block(name, 1, 65, z),
    block(name, 2, 65, z),
  ]
}

function context(blocks: readonly Block[] = []) {
  const entity = { position: new Vec3(0, 64, 0), yaw: 0 }
  const game: Pick<Bot['game'], 'dimension'> = { dimension: 'the_nether' }
  const world = { blocks }
  const bot = {
    entity,
    game,
    canSeeBlock: vi.fn<Bot['canSeeBlock']>().mockReturnValue(true),
    blockAt: (position: Vec3) => world.blocks.find((block) => block.position.equals(position)) ?? null,
    findBlocks: vi.fn(
      ({ matching, maxDistance = 16, useExtraInfo, count = 1 }: Parameters<Bot['findBlocks']>[0]) =>
        world.blocks
          .filter((block) => typeof matching === 'function' && matching(block))
          .filter((block) => block.position.distanceTo(entity.position) <= maxDistance)
          .filter((block) => typeof useExtraInfo !== 'function' || useExtraInfo(block))
          .slice(0, count)
          .map((block) => block.position),
    ),
  }
  const moveTo = vi.fn<FortressSearchContext['movement']['moveTo']>((target) => {
    entity.position.set(target.x, target.y, target.z)
    return Promise.resolve(true)
  })
  const stop = vi.fn()
  const ctx = { bot, movement: { moveTo, stop }, clock: { now: () => 10 } } satisfies FortressSearchContext
  return { ctx, bot, world, moveTo, stop }
}

describe('find_fortress', () => {
  it('scouts west through the real body adapter and restores its owned pathfinder state', async () => {
    const wall = brickWall().map(({ name, position }) =>
      block(name, -25 - position.x, position.y, position.z),
    )
    const { bot } = context(wall)
    bot.entity.yaw = Math.PI / 2
    const original = { canDig: true }
    const finder = {
      goal: null as object | null,
      movements: original,
      setGoal(next: object | null) {
        finder.goal = next
      },
      setMovements(next: typeof original) {
        finder.movements = next
      },
      goto: vi.fn((goal: { x: number; y: number; z: number }) => {
        expect(finder.movements).toMatchObject({ canDig: false, allowParkour: false, scafoldingBlocks: [] })
        finder.goal = goal
        bot.entity.position.set(goal.x, goal.y, goal.z)
        return Promise.resolve()
      }),
    }
    const body = {
      ...bot,
      registry: minecraftData('1.21.4'),
      pathfinder: finder,
      blockAt: (position: Vec3) =>
        bot.blockAt(position) ?? block('netherrack', position.x, position.y, position.z),
    }
    const ctx: BodyContext = {
      bot: body as unknown as Bot,
      clock: { now: () => 10, sleep: vi.fn() },
      record: vi.fn(),
      onPathError: vi.fn(),
    }

    await expect(findFortressSkill.run(ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
      out: { position: { x: -25, y: 64, z: 4 } },
    })
    expect(finder.goto).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ x: -8, y: 64, z: 0 }))
    expect(finder.goal).toBeNull()
    expect(finder.movements).toBe(original)
  })

  it('reports the nearest regular brick and supporting evidence in a visible structure', async () => {
    const { ctx, moveTo } = context([
      block('nether_bricks', 0, 64, 2),
      ...brickWall(),
      block('nether_brick_fence', 0, 66, 4),
    ])

    const result = await findFortress.run(ctx, {}, new AbortController().signal)

    expect(result).toEqual({
      ok: true,
      out: { position: { x: 0, y: 64, z: 4 }, visibleBricks: 6, hasFenceOrStairs: true },
      took: 0,
    })
    expect(moveTo).not.toHaveBeenCalled()
  })

  it('ignores a single brick, disconnected brick fragments and decorative red Nether brickwork', async () => {
    const { ctx, moveTo, stop } = context([
      ...brickWall(3, 'red_nether_bricks'),
      ...[1, 3, 5, 7, 9, 11].map((x) => block('nether_bricks', x, 64, 4)),
    ])

    const result = await findFortress.run(ctx, { direction: 'south' }, new AbortController().signal)

    expect(result).toMatchObject({ ok: false, code: 'TARGET_GONE' })
    expect(moveTo.mock.calls.map(([target]) => target)).toEqual([
      { x: 0, y: 64, z: 8 },
      { x: 0, y: 64, z: 16 },
      { x: 0, y: 64, z: 24 },
    ])
    expect(stop).toHaveBeenCalledTimes(3)
  })

  it('requires structural extent beyond a single straight decorative row', async () => {
    const row = Array.from({ length: 8 }, (_, i) => block('nether_bricks', i, 64, 3))
    const { ctx } = context([...row, block('nether_brick_fence', 0, 65, 3)])

    const result = await findFortress.run(ctx, {}, new AbortController().signal)

    expect(result).toMatchObject({ ok: false, code: 'TARGET_GONE' })
  })

  it('does not recognise an occluded fortification from loaded chunk data alone', async () => {
    const { ctx, bot } = context(brickWall())
    bot.canSeeBlock.mockReturnValue(false)

    const result = await findFortress.run(ctx, {}, new AbortController().signal)

    expect(bot.canSeeBlock).toHaveBeenCalled()
    expect(result).toMatchObject({ ok: false, code: 'TARGET_GONE' })
  })

  it('rescans after a short northward walk and stops once a new clue is visible', async () => {
    const { ctx, bot, world, moveTo, stop } = context()
    moveTo.mockImplementationOnce((target) => {
      world.blocks = brickWall(-10)
      bot.entity.position.set(target.x, target.y, target.z)
      return Promise.resolve(true)
    })

    const result = await findFortress.run(ctx, { direction: 'north' }, new AbortController().signal)

    expect(result).toMatchObject({ ok: true, out: { position: { x: 0, y: 64, z: -10 } } })
    expect(moveTo).toHaveBeenCalledExactlyOnceWith({ x: 0, y: 64, z: -8 }, expect.any(AbortSignal))
    expect(stop).toHaveBeenCalledOnce()
  })

  it('scouts west over changing terrain and caps the final step at the requested radius', async () => {
    const wall = brickWall().map(({ name, position }) =>
      block(name, -62 - position.x, position.y + 3, position.z),
    )
    const { ctx, bot, moveTo } = context(wall)
    moveTo.mockImplementation((target) => {
      // The pathfinder can finish a short leg one block higher than its requested waypoint.
      bot.entity.position.set(target.x, target.y + 1, target.z)
      return Promise.resolve(true)
    })
    const args = findFortress.args.parse({ direction: 'west', radius: 45 })

    await expect(findFortress.run(ctx, args, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
      out: { position: { x: -62, z: 4 } },
    })
    expect(moveTo.mock.calls.map(([target]) => target.x)).toEqual([-8, -16, -24, -32, -40, -45])
    expect(moveTo.mock.calls.map(([target]) => target.y)).toEqual([64, 65, 66, 67, 68, 69])
  })

  it('returns NO_PATH when movement is blocked and reveals no observation', async () => {
    const { ctx, bot, moveTo, stop } = context()
    moveTo.mockResolvedValue(false)

    const result = await findFortress.run(ctx, {}, new AbortController().signal)

    expect(result).toMatchObject({ ok: false, code: 'NO_PATH' })
    expect(moveTo).toHaveBeenCalledOnce()
    expect(bot.findBlocks).toHaveBeenCalledTimes(2)
    expect(stop).toHaveBeenCalledOnce()
  })

  it('requires the Nether before scanning and again after movement', async () => {
    const { ctx, bot, moveTo } = context()
    bot.game.dimension = 'overworld'
    expect(findFortress.preconditions(ctx, {})).toEqual([{ need: 'Nether' }])
    await expect(findFortress.run(ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
    expect(bot.findBlocks).not.toHaveBeenCalled()

    bot.game.dimension = 'the_nether'
    moveTo.mockImplementationOnce(() => {
      bot.game.dimension = 'overworld'
      return Promise.resolve(true)
    })
    await expect(findFortress.run(ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
    expect(bot.findBlocks).toHaveBeenCalledOnce()
  })

  it('propagates cancellation and stops the active movement', async () => {
    const { ctx, moveTo, stop } = context()
    moveTo.mockImplementationOnce(() => new Promise(() => undefined))
    const controller = new AbortController()
    const pending = findFortress.run(ctx, {}, controller.signal)
    await vi.waitFor(() => {
      expect(moveTo).toHaveBeenCalledOnce()
    })

    controller.abort()

    await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(moveTo.mock.calls[0]?.[1].aborted).toBe(true)
    expect(stop).toHaveBeenCalledOnce()
  })

  it('times out a stalled movement, aborts the seam and clears its timer', async () => {
    vi.useFakeTimers()
    try {
      const { ctx, moveTo, stop } = context()
      moveTo.mockImplementationOnce(() => new Promise(() => undefined))
      const pending = findFortress.run(ctx, {}, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(20_000)

      await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
      expect(moveTo.mock.calls[0]?.[1].aborted).toBe(true)
      expect(stop).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
