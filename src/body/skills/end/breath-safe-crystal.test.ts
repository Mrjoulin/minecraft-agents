import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { failed, succeeded, type SkillResult, type SkillSpec } from '../../../contracts/index.js'
import { position, systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { dangerAt, interruptForNearbyDragon, protectCrystalFromBreath } from './breath-safe-crystal.js'
import { protectEndTravel } from './index.js'

type Bot = BodyContext['bot']
type Control = Parameters<Bot['setControlState']>[0]
type Ctx = Pick<BodyContext, 'bot' | 'clock'>
const Args = z.object({ crystalId: z.number() })
type CrystalArgs = z.infer<typeof Args>
const FLOOR_Y = 64
const CRYSTAL_ID = 17
const PROJECTILE_ID = 18

function setup() {
  const inputs = new Set<Control>()
  const crystal = { id: CRYSTAL_ID, name: 'end_crystal', isValid: true }
  const projectile = {
    id: PROJECTILE_ID,
    name: 'dragon_fireball',
    isValid: true,
    position: new Vec3(0.5, FLOOR_Y + 0.9, -5),
    velocity: new Vec3(0, 0, 0.6),
  }
  const entities: Record<number, typeof crystal | typeof projectile> = { [CRYSTAL_ID]: crystal }
  const player = {
    position: new Vec3(0.5, FLOOR_Y, 0.5),
    velocity: new Vec3(0, 0, 0),
    isValid: true,
    onGround: true,
    height: 1.8,
    pitch: 0,
  }
  const bot = Object.assign(new EventEmitter(), {
    entity: player,
    entities,
    game: { dimension: 'the_end' },
    registry: { entitiesByName: {} },
    pathfinder: { goal: null as object | null },
    getControlState: (key: Control) => inputs.has(key),
    setControlState: vi.fn((key: Control, held: boolean) => {
      if (held) inputs.add(key)
      else inputs.delete(key)
    }),
    look: vi.fn(() => Promise.resolve()),
    blockAt: ({ y }: Vec3) =>
      y === player.position.y - 1
        ? { name: 'end_stone', shapes: [[0, 0, 0, 1, 1, 1]] }
        : { name: 'air', shapes: [] },
  })
  const cancelDraw = vi.fn()
  const run = vi.fn<SkillSpec<Ctx, CrystalArgs, null>['run']>().mockResolvedValue(succeeded(null, 0))
  run.mockImplementationOnce((_, __, signal) => {
    return new Promise<SkillResult<null>>((resolve) => {
      signal.addEventListener(
        'abort',
        () => {
          cancelDraw()
          resolve(failed('CANCELLED', 'Stopped the draw', 0))
        },
        { once: true },
      )
    })
  })
  const inspectFooting = vi.fn(() => 'supported' as const)
  const spec = protectCrystalFromBreath(
    { name: 'destroy_crystal', description: 'Destroy one crystal', args: Args, preconditions: () => [], run },
    inspectFooting,
  )
  return { bot, player, entities, projectile, inputs, run, cancelDraw, inspectFooting, spec }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('releases the draw before dodging a fireball and verifies new footing after displacement', async () => {
  const f = setup()
  // The fake emits real movement events and supplies the fields used by the crystal guard and checked step.
  const ctx = { bot: f.bot as unknown as Bot, clock: systemClock }
  const args = { crystalId: CRYSTAL_ID }
  const result = f.spec.run(ctx, args, new AbortController().signal)
  expect(f.run).toHaveBeenCalledOnce()

  f.entities[PROJECTILE_ID] = f.projectile
  f.bot.emit('entityMoved', f.projectile)
  await vi.advanceTimersByTimeAsync(0)
  expect(f.cancelDraw).toHaveBeenCalledOnce()
  expect(f.bot.setControlState).toHaveBeenCalledWith('forward', true)
  expect(f.cancelDraw.mock.invocationCallOrder[0]).toBeLessThan(
    f.bot.setControlState.mock.invocationCallOrder[0] ?? 0,
  )

  f.player.onGround = false
  f.player.position.y += 0.25
  f.bot.emit('physicsTick')
  f.projectile.isValid = false
  await vi.advanceTimersByTimeAsync(100)
  expect(f.inputs.has('forward')).toBe(false)
  expect(f.run).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1_250)
  expect(f.run).toHaveBeenCalledOnce()

  const landing = new Vec3(0.75, FLOOR_Y - 1, 0.5)
  f.player.position.update(landing)
  f.player.onGround = true
  await vi.advanceTimersByTimeAsync(100)
  expect(f.inspectFooting).toHaveBeenCalledWith(f.bot, landing, landing)
  await expect(result).resolves.toMatchObject({ ok: true })
  expect(f.run.mock.calls.map(([, invocation]) => invocation)).toEqual([args, args])
  expect(f.bot.listenerCount('entityMoved')).toBe(0)
  expect(f.bot.listenerCount('physicsTick')).toBe(0)
})

it('uses available food to recover before another crystal attack at low health', async () => {
  const f = setup()
  Object.assign(f.bot, { health: 8 })
  const calls: string[] = []
  const recovery = {
    canEat: vi.fn(() => true),
    run: vi.fn(() => {
      calls.push('eat')
      return Promise.resolve(succeeded({ ate: 'cooked_beef' }, 0))
    }),
  }
  const spec = protectCrystalFromBreath(
    {
      name: 'destroy_crystal',
      description: 'Destroy one crystal',
      args: Args,
      preconditions: () => [],
      run: vi.fn(() => {
        calls.push('attack')
        return Promise.resolve(succeeded(null, 0))
      }),
    },
    f.inspectFooting,
    recovery,
  )

  await spec.run(
    { bot: f.bot as unknown as Bot, clock: systemClock },
    { crystalId: CRYSTAL_ID },
    new AbortController().signal,
  )

  expect(calls).toEqual(['eat', 'attack'])
  expect((f.bot as unknown as Bot).health).toBe(8)
  expect(recovery.canEat).toHaveBeenCalledOnce()
  expect(f.inspectFooting).toHaveBeenCalled()
  expect(recovery.run).toHaveBeenCalledOnce()
})

it('treats a nearby dragon as an unsafe crystal attack position', () => {
  const f = setup()
  const dragon = {
    id: PROJECTILE_ID + 1,
    name: 'ender_dragon',
    isValid: true,
    position: new Vec3(0.5, FLOOR_Y, 12),
    velocity: new Vec3(0, 0, 0),
  }
  Object.assign(f.bot, { entities: { ...f.entities, [dragon.id]: dragon } })

  expect(dangerAt(f.bot as unknown as Bot)).toBe(true)
})

it('interrupts End travel when the dragon enters the nearby attack range', async () => {
  const f = setup()
  const dragon = {
    id: PROJECTILE_ID + 1,
    name: 'ender_dragon',
    isValid: true,
    position: new Vec3(0.5, FLOOR_Y, 12),
    velocity: new Vec3(0, 0, 0),
  }
  Object.assign(f.bot, { entities: { ...f.entities, [dragon.id]: dragon } })
  const traveling = interruptForNearbyDragon(
    f.bot as unknown as Bot,
    new AbortController().signal,
    (signal) =>
      new Promise((resolve) => {
        signal.addEventListener(
          'abort',
          () => {
            resolve('stopped')
          },
          { once: true },
        )
      }),
  )

  f.bot.emit('physicsTick')

  await expect(traveling).resolves.toBe('dragon')
  expect(f.bot.listenerCount('physicsTick')).toBe(0)
})

it('waits for interrupted End travel to release its goal and resumes within the original time budget', async () => {
  const f = setup()
  const ctx: BodyContext = {
    // The fake covers the observable stance and controls used by local hazard avoidance.
    bot: f.bot as unknown as Bot,
    clock: systemClock,
    record: vi.fn(),
    onPathError: vi.fn(),
  }
  const cancelled = vi.fn()
  const travel = vi.fn<Parameters<typeof protectEndTravel>[0]>().mockResolvedValue(true)
  travel.mockImplementationOnce(({ signal }) => {
    f.bot.pathfinder.goal = {}
    return new Promise<boolean>((resolve) => {
      signal?.addEventListener(
        'abort',
        () => {
          cancelled()
          setTimeout(() => {
            f.bot.pathfinder.goal = null
            resolve(false)
          }, 100)
        },
        { once: true },
      )
    })
  })
  const destination = position(25, FLOOR_Y, 0.5)
  const pending = protectEndTravel(travel)(ctx, destination, 2, 1_000)
  f.entities[PROJECTILE_ID] = f.projectile
  f.bot.emit('entityMoved', f.projectile)
  await vi.advanceTimersByTimeAsync(50)
  expect(cancelled).toHaveBeenCalledOnce()
  expect(f.bot.setControlState).not.toHaveBeenCalled()

  await vi.advanceTimersByTimeAsync(50)
  expect(f.inputs.has('forward')).toBe(true)
  f.player.position.z += 0.25
  f.projectile.isValid = false
  f.bot.emit('physicsTick')
  await expect(pending).resolves.toBe(true)
  expect(f.inputs.has('forward')).toBe(false)
  expect(travel.mock.calls.map(([, at, range, remaining]) => [at, range, remaining])).toEqual([
    [destination, 2, 1_000],
    [destination, 2, 900],
  ])
  expect(f.bot.listenerCount('entityMoved')).toBe(0)
  expect(f.bot.listenerCount('physicsTick')).toBe(0)
})
