import { Vec3 } from 'vec3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BodyContext } from '../../context.js'
import { createSwimOutSkill, nearestExit } from './swim-out.js'

type Bot = BodyContext['bot']
const AIR = { name: 'air', boundingBox: 'empty' }
const STONE = { name: 'stone', boundingBox: 'block' }
const WATER = { name: 'water', boundingBox: 'empty' }
type Cell = { readonly name: string; readonly boundingBox: string } | null

/** A pond to the west (x ≤ 3), dry land at x ≥ 4 with standable footing at y 64. */
const POND: (point: Vec3) => Cell = (point) =>
  point.x <= 3 ? (point.y <= 62 ? STONE : WATER) : point.y <= 63 ? STONE : AIR
const OPEN_WATER: (point: Vec3) => Cell = (point) => (point.y <= 62 ? STONE : WATER)

const SHORE_EXIT = new Vec3(4, 64, 0)
const SHORE_STAND = { x: 4.5, y: 64, z: 0.5 }
// One instance for the file: the "last failed aim" memory is per bot, and every test builds its own.
const swimOutSkill = createSwimOutSkill()

function fixture(
  terrain: (point: Vec3) => Cell,
  options: { msPerPoll?: number; oxygen?: number; surfaceEveryPolls?: number } = {},
) {
  const entity = {
    position: new Vec3(0.5, 63, 0.5),
    velocity: new Vec3(0, 0, 0),
    height: 1.8,
    onGround: false,
  }
  const bot = {
    entity,
    blockAt: vi.fn(terrain),
    oxygenLevel: options.oxygen ?? 10,
    lookAt: vi.fn<(point: Vec3) => Promise<void>>().mockResolvedValue(undefined),
    setControlState: vi.fn(),
    clearControlStates: vi.fn(),
  }
  let polls = 0
  const sleep = vi.fn(() => {
    polls++
    if (polls % (options.surfaceEveryPolls ?? Infinity) === 0) {
      entity.position = new Vec3(SHORE_STAND.x, SHORE_STAND.y, SHORE_STAND.z)
      entity.onGround = true
      bot.oxygenLevel = 20
    }
    return Promise.resolve()
  })
  const ctx: BodyContext = {
    // The double exposes the controls and nearby blocks the swim needs; no pathfinder is involved.
    bot: bot as unknown as Bot,
    clock: { now: () => polls * (options.msPerPoll ?? 0), sleep },
    record: vi.fn(),
    onPathError: vi.fn(),
  }
  return { ctx, bot, entity, sleep }
}

describe('swim out', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('aims at the nearest dry shore cell', () => {
    const { bot } = fixture(POND)
    expect(nearestExit(bot as unknown as Bot)).toEqual(SHORE_EXIT)
    const adrift = fixture(OPEN_WATER)
    expect(nearestExit(adrift.bot as unknown as Bot)).toBeNull()
  })

  it('sizes the attempt to the air the body still has', () => {
    const low = fixture(POND, { oxygen: 10 })
    expect(swimOutSkill.estimate?.(low.ctx, {})).toEqual({ seconds: 7 })
    const full = fixture(POND, { oxygen: 20 })
    expect(swimOutSkill.estimate?.(full.ctx, {})).toEqual({ seconds: 14 })
  })

  it('swims toward the shore and ends standing on ground with the air back', async () => {
    const f = fixture(POND, { surfaceEveryPolls: 2 })

    await expect(swimOutSkill.run(f.ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
      out: { position: SHORE_STAND },
    })
    expect(f.bot.setControlState.mock.calls).toContainEqual(['jump', true])
    expect(f.bot.setControlState.mock.calls).toContainEqual(['forward', true])
    expect(f.bot.lookAt).toHaveBeenCalledWith(new Vec3(4.5, 64, 0.5))
    expect(f.bot.clearControlStates).toHaveBeenCalledOnce()
  })

  it('returns to the nearest shore once a swim has worked', async () => {
    const f = fixture(POND, { surfaceEveryPolls: 1 })
    await expect(swimOutSkill.run(f.ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
    })

    await expect(swimOutSkill.run(f.ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
    })
    expect(f.bot.lookAt).toHaveBeenLastCalledWith(new Vec3(4.5, 64, 0.5))
  })

  it('reports TIMEOUT when no shore is reachable within the remaining air', async () => {
    const f = fixture(OPEN_WATER, { msPerPoll: 3_500 })

    await expect(swimOutSkill.run(f.ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'TIMEOUT',
    })
    expect(f.bot.clearControlStates).toHaveBeenCalledOnce()
  })

  it('gives a low-air body a shorter budget than a fresh one', async () => {
    const drowning = fixture(OPEN_WATER, { msPerPoll: 5_000, oxygen: 5 })
    await expect(swimOutSkill.run(drowning.ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'TIMEOUT',
    })
    const nearFull = fixture(OPEN_WATER, { msPerPoll: 5_000, oxygen: 20 })
    await expect(swimOutSkill.run(nearFull.ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'TIMEOUT',
    })
    // 5 air ran out after one poll, 20 air lasted three: the budget scales with the air left.
    expect(drowning.sleep).toHaveBeenCalledTimes(1)
    expect(nearFull.sleep).toHaveBeenCalledTimes(3)
  })

  it('picks a different dry cell after a try drowned itself against the nearest one', async () => {
    const f = fixture(POND, { msPerPoll: 4_000 })
    await expect(swimOutSkill.run(f.ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'TIMEOUT',
    })
    const firstTarget = f.bot.lookAt.mock.calls[0]?.[0]
    expect(firstTarget).toEqual(new Vec3(4.5, 64, 0.5))

    const controller = new AbortController()
    f.ctx.clock.sleep = vi.fn(() => {
      controller.abort()
      return Promise.resolve()
    })
    await swimOutSkill.run(f.ctx, {}, controller.signal)
    const secondTarget = f.bot.lookAt.mock.calls[2]?.[0]
    expect(secondTarget).toBeDefined()
    expect(secondTarget).not.toEqual(firstTarget)
  })

  it('never grabs the controls when the caller has already cancelled', async () => {
    const f = fixture(POND)
    const result = await swimOutSkill.run(f.ctx, {}, AbortSignal.abort())

    expect(result).toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(f.bot.setControlState).not.toHaveBeenCalled()
    expect(f.bot.clearControlStates).not.toHaveBeenCalled()
  })

  it('lets go of the controls when cancelled mid-swim', async () => {
    const f = fixture(POND)
    const controller = new AbortController()
    f.ctx.clock.sleep = vi.fn(() => {
      controller.abort()
      return Promise.resolve()
    })

    await expect(swimOutSkill.run(f.ctx, {}, controller.signal)).resolves.toMatchObject({
      ok: false,
      code: 'CANCELLED',
    })
    expect(f.bot.clearControlStates).toHaveBeenCalledOnce()
  })
})
