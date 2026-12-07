import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import { systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { allowLocalCrystalSelection } from './destroy-crystal.js'
import { createDestroyCrystalSkill } from './index.js'

type Bot = BodyContext['bot']
type Action = (target: Bot['entity'], signal: AbortSignal) => Promise<SkillResult<unknown>>

const TARGET_ID = 17
const TARGET_POS = new Vec3(20.5, 71, 0.5)
const AIR = { name: 'air', shapes: [] }
const BARS = { name: 'iron_bars', shapes: [] }
const FLOOR = { name: 'end_stone', shapes: [[0, 0, 0, 1, 1, 1]] }
const CLEANUP_MS = 200

function setup() {
  const target = { id: TARGET_ID, name: 'end_crystal', isValid: true, position: TARGET_POS.clone() }
  const client = new EventEmitter()
  const state = { cage: BARS as typeof BARS | null, floor: FLOOR as typeof FLOOR | null }
  const entities: Record<number, typeof target | undefined> = { [TARGET_ID]: target }
  const bot = Object.assign(new EventEmitter(), {
    entities,
    _client: client,
    game: { dimension: 'the_end' },
    entity: { position: new Vec3(0.5, 65, 0.5), onGround: true },
    blockAt: ({ x, y, z }: Vec3) => {
      if (y === 64) return state.floor
      if (
        x === Math.floor(target.position.x) + 1 &&
        y === Math.floor(target.position.y) &&
        z === Math.floor(target.position.z)
      )
        return state.cage
      return AIR
    },
  })
  const access = vi.fn<Action>().mockResolvedValue(succeeded(null, 0))
  const shoot = vi.fn<Action>().mockImplementation(() => {
    const { x, y, z } = target.position
    client.emit('explosion', { x, y, z })
    bot.emit('entityGone', target)
    return Promise.resolve(succeeded(null, 0))
  })
  const ctx = { bot: bot as unknown as Bot, clock: systemClock }
  const controller = new AbortController()
  const skill = createDestroyCrystalSkill(shoot, access)
  const args = { crystalId: TARGET_ID }
  return {
    access,
    shoot,
    state,
    target,
    bot,
    client,
    ctx,
    controller,
    skill,
    args,
    run: () => skill.run(ctx, args, controller.signal),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it.each([AIR, BARS])(
  'approaches an observed distant crystal with %s, then shoots from verified range',
  async (cage) => {
    const fixture = setup()
    fixture.state.cage = cage
    fixture.target.position = new Vec3(65, 70, 0.5)
    fixture.access.mockImplementation(() => {
      expect(fixture.shoot).not.toHaveBeenCalled()
      fixture.state.cage = AIR
      fixture.bot.entity.position.x = 24.5
      return Promise.resolve(succeeded(null, 0))
    })
    expect(fixture.skill.preconditions(fixture.ctx, fixture.args)).toEqual([])
    await expect(fixture.run()).resolves.toMatchObject({
      ok: true,
      out: { crystalId: TARGET_ID, shotsFired: 1 },
    })
    expect(fixture.access).toHaveBeenCalledExactlyOnceWith(fixture.target, expect.any(AbortSignal))
    expect(fixture.shoot.mock.calls[0]?.[0]).toBe(fixture.target)
    expect(fixture.client.listenerCount('explosion')).toBe(0)
  },
)

it('uses a verified partial cage opening and rechecks it at release', async () => {
  const fixture = setup()
  let trajectoryClear = false
  const hasClearTrajectory = vi.fn(() => trajectoryClear)
  fixture.access.mockImplementation(() => {
    trajectoryClear = true
    return Promise.resolve(succeeded(null, 0))
  })
  const shoot = vi.fn((target: Bot['entity'], signal: AbortSignal, canRelease: () => boolean) => {
    expect(canRelease()).toBe(true)
    trajectoryClear = false
    expect(canRelease()).toBe(false)
    trajectoryClear = true
    return fixture.shoot(target, signal)
  })
  const skill = createDestroyCrystalSkill(shoot, fixture.access, hasClearTrajectory)
  const pending = skill.run(fixture.ctx, fixture.args, fixture.controller.signal)
  await vi.advanceTimersByTimeAsync(2_000)
  await expect(pending).resolves.toMatchObject({ ok: true, out: { crystalId: TARGET_ID, shotsFired: 1 } })
  expect(fixture.state.cage).toBe(BARS)
  expect(fixture.access).toHaveBeenCalledOnce()
  expect(shoot).toHaveBeenCalledOnce()
})

it('repositions from a verified stance when a pillar blocks the shot at an uncaged crystal', async () => {
  const fixture = setup()
  fixture.state.cage = AIR
  let clear = false
  fixture.access.mockImplementation(() => {
    expect(fixture.shoot).not.toHaveBeenCalled()
    clear = true
    return Promise.resolve(succeeded(null, 0))
  })
  const skill = createDestroyCrystalSkill(fixture.shoot, fixture.access, () => clear)
  const outcome = await skill.run(fixture.ctx, fixture.args, fixture.controller.signal)
  expect(outcome).toMatchObject({ ok: true, out: { crystalId: TARGET_ID, shotsFired: 1 } })
  expect(fixture.access).toHaveBeenCalledExactlyOnceWith(fixture.target, expect.any(AbortSignal))
})

it('does not call access for an already open crystal', async () => {
  const fixture = setup()
  fixture.state.cage = AIR
  await expect(fixture.run()).resolves.toMatchObject({ ok: true })
  expect(fixture.access).not.toHaveBeenCalled()
})

it('locks an observed locally shootable crystal with no ID and refuses an incomplete survey', async () => {
  const fixture = setup()
  const stationary = { velocity: new Vec3(0, 0, 0) }
  Object.assign(fixture.target, stationary)
  const closer = { ...fixture.target, ...stationary, id: TARGET_ID + 1, position: new Vec3(15, 70, 0.5) }
  Object.assign(fixture.bot.entities, { [closer.id]: closer })
  Object.assign(fixture.bot.entity, { isValid: true, velocity: new Vec3(0, 0, 0) })
  Object.assign(fixture.bot, {
    pathfinder: { goal: null },
    getControlState: () => false,
    world: { getColumn: () => ({}) },
  })
  const hasAim = (_bot: Bot, target: Bot['entity']) => target.id === TARGET_ID
  const skill = allowLocalCrystalSelection(
    createDestroyCrystalSkill(fixture.shoot, fixture.access, hasAim),
    hasAim,
  )
  const input = skill.args.parse({})

  await expect(skill.run(fixture.ctx, input, fixture.controller.signal)).resolves.toMatchObject({
    ok: true,
    out: { crystalId: TARGET_ID, shotsFired: 1 },
  })
  expect(fixture.shoot.mock.calls[0]?.[0]).toBe(fixture.target)
  expect(fixture.access).not.toHaveBeenCalled()

  fixture.state.cage = null
  await expect(skill.run(fixture.ctx, input, fixture.controller.signal)).resolves.toMatchObject({
    ok: false,
    code: 'TARGET_GONE',
  })
  expect(fixture.shoot).toHaveBeenCalledOnce()
})

it.each(['unknown footing', 'airborne', 'wrong dimension', 'unknown cage'] as const)(
  'does not delegate access with %s',
  async (condition) => {
    const fixture = setup()
    if (condition === 'unknown footing') fixture.state.floor = null
    if (condition === 'airborne') fixture.bot.entity.onGround = false
    if (condition === 'wrong dimension') fixture.bot.game.dimension = 'overworld'
    if (condition === 'unknown cage') fixture.state.cage = null
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(2_000)
    await expect(pending).resolves.toMatchObject({
      ok: false,
      code: condition === 'unknown cage' ? 'NO_PATH' : 'DANGER',
    })
    expect(fixture.access).not.toHaveBeenCalled()
    expect(fixture.shoot).not.toHaveBeenCalled()
  },
)

it.each(['caged', 'unknown', 'outside witness range', 'unsupported stance'] as const)(
  'does not shoot if access ends %s',
  async (condition) => {
    const fixture = setup()
    fixture.access.mockImplementation(() => {
      if (condition === 'unknown') fixture.state.cage = null
      if (condition === 'outside witness range') {
        fixture.state.cage = AIR
        fixture.bot.entity.position.x = -48
      }
      if (condition === 'unsupported stance') {
        fixture.state.cage = AIR
        fixture.state.floor = AIR
      }
      return Promise.resolve(succeeded(null, 0))
    })
    const pending = fixture.run()
    await vi.advanceTimersByTimeAsync(2_000)
    await expect(pending).resolves.toMatchObject({
      ok: false,
      code: condition === 'unsupported stance' ? 'DANGER' : 'NO_PATH',
    })
    expect(fixture.access).toHaveBeenCalledOnce()
    expect(fixture.shoot).not.toHaveBeenCalled()
  },
)

it('waits briefly for initially unknown post-access blocks to become observable', async () => {
  const fixture = setup()
  fixture.access.mockImplementation(() => {
    fixture.state.cage = null
    setTimeout(() => {
      fixture.state.cage = AIR
    }, 250)
    return Promise.resolve(succeeded(null, 0))
  })
  const pending = fixture.run()
  await vi.advanceTimersByTimeAsync(200)
  expect(fixture.shoot).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(300)
  await expect(pending).resolves.toMatchObject({ ok: true, out: { crystalId: TARGET_ID, shotsFired: 1 } })
})

it.each(['lost', 'reused'] as const)(
  'rejects access completion with the original target %s',
  async (condition) => {
    const fixture = setup()
    fixture.access.mockImplementation(() => {
      fixture.state.cage = AIR
      fixture.bot.entities[TARGET_ID] = condition === 'lost' ? undefined : { ...fixture.target }
      return Promise.resolve(succeeded(null, 0))
    })
    await expect(fixture.run()).resolves.toMatchObject({ ok: false, code: 'TARGET_GONE' })
    expect(fixture.shoot).not.toHaveBeenCalled()
  },
)

it.each(['deadline', 'caller', 'target loss'] as const)(
  'waits for access cleanup after %s interruption',
  async (interruption) => {
    const fixture = setup()
    const released = vi.fn()
    fixture.access.mockImplementation(
      (_, signal) =>
        new Promise((resolve) => {
          signal.addEventListener(
            'abort',
            () => {
              setTimeout(() => {
                released()
                resolve(failed('CANCELLED', 'Access inputs released', 0))
              }, CLEANUP_MS)
            },
            { once: true },
          )
        }),
    )
    const pending = fixture.run()
    const completed = vi.fn()
    void pending.then(completed)
    if (interruption === 'deadline') await vi.advanceTimersByTimeAsync(40_000)
    if (interruption === 'caller') fixture.controller.abort()
    if (interruption === 'target loss') fixture.bot.emit('entityGone', fixture.target)
    await vi.advanceTimersByTimeAsync(0)
    expect(fixture.access.mock.calls[0]?.[1].aborted).toBe(true)
    expect(released).not.toHaveBeenCalled()
    expect(completed).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(CLEANUP_MS)
    const code =
      interruption === 'deadline' ? 'TIMEOUT' : interruption === 'caller' ? 'CANCELLED' : 'TARGET_GONE'
    await expect(pending).resolves.toMatchObject({ ok: false, code })
    expect(released).toHaveBeenCalledOnce()
    expect(fixture.shoot).not.toHaveBeenCalled()
    expect(fixture.bot.listenerCount('entityGone')).toBe(0)
    expect(fixture.bot.listenerCount('game')).toBe(0)
  },
)
