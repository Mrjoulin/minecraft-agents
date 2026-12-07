import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { failed, succeeded, type SkillResult, type SkillSpec } from '../../../contracts/index.js'
import { systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { protectCrystalFromBreath } from './breath-safe-crystal.js'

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
    pathfinder: { goal: null },
    getControlState: (key: Control) => inputs.has(key),
    setControlState: vi.fn((key: Control, held: boolean) => {
      if (held) inputs.add(key)
      else inputs.delete(key)
    }),
    look: vi.fn(() => Promise.resolve()),
    blockAt: ({ y }: Vec3) => ({ name: y === player.position.y - 1 ? 'end_stone' : 'air' }),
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
  await vi.advanceTimersByTimeAsync(100)
  expect(f.inputs.has('forward')).toBe(false)
  expect(f.run).toHaveBeenCalledOnce()

  const landing = new Vec3(0.75, FLOOR_Y - 1, 0.5)
  f.player.position.update(landing)
  f.player.onGround = true
  f.projectile.isValid = false
  await vi.advanceTimersByTimeAsync(100)
  expect(f.inspectFooting).toHaveBeenCalledWith(f.bot, landing, landing)
  await expect(result).resolves.toMatchObject({ ok: true })
  expect(f.run.mock.calls.map(([, invocation]) => invocation)).toEqual([args, args])
  expect(f.bot.listenerCount('entityMoved')).toBe(0)
  expect(f.bot.listenerCount('physicsTick')).toBe(0)
})
