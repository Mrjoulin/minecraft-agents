import { describe, expect, it } from 'vitest'
import { Vec3 } from 'vec3'
import type { BodyContext } from '../../context.js'
import { createEyeLog } from './eye-log.js'
import { createThrowEyeSkill } from './throw-eye.js'

interface FakeEntity {
  readonly id: number
  readonly name: string
  readonly position: Vec3
  readonly getDroppedItem: () => { readonly name: string } | null
}

/**
 * A bot whose eye flies from (0, 70, 0) in `step` increments of 1 tick of fake time, then drops (or breaks).
 * Fake time moves only when the skill sleeps, so the whole flight runs in microseconds.
 */
function throwScenario(options: { readonly drops: boolean; readonly step: Vec3; readonly eyes?: number }) {
  let now = 0
  let thrownAt: number | null = null
  const eyes = { count: options.eyes ?? 3 }
  const entities: Record<number, FakeEntity> = {}
  const FLIGHT_STEPS = 24
  const dropped = options.drops
  const clock = {
    now: () => now,
    sleep: (ms: number) => {
      now += ms
      if (thrownAt === null) return Promise.resolve()
      const flown = Math.floor((now - thrownAt) / 100)
      delete entities[9]
      if (flown >= 1 && flown <= FLIGHT_STEPS) {
        entities[9] = {
          id: 9,
          name: 'eye_of_ender',
          position: new Vec3(0, 70, 0).plus(options.step.scaled(flown)),
          getDroppedItem: () => null,
        }
      }
      if (flown > FLIGHT_STEPS && dropped && !entities[10]) {
        entities[10] = {
          id: 10,
          name: 'item',
          position: new Vec3(0, 66, 0).plus(options.step.scaled(FLIGHT_STEPS)),
          getDroppedItem: () => ({ name: 'ender_eye' }),
        }
      }
      return Promise.resolve()
    },
  }
  const item = {
    name: 'ender_eye',
    get count() {
      return eyes.count
    },
  }
  const bot = {
    game: { dimension: 'minecraft:overworld' },
    entities,
    entity: { position: new Vec3(0, 70, 0) },
    inventory: { items: () => (eyes.count > 0 ? [item] : []) },
    equip: () => Promise.resolve(),
    activateItem: () => {
      eyes.count -= 1
      thrownAt = now
    },
  }
  const ctx = { bot, clock, record: () => undefined, onPathError: () => undefined } as unknown as BodyContext
  return { ctx, entities, eyes }
}

const SIGNAL = new AbortController().signal
const NORTH_WEST_STEP = new Vec3(-0.25, 0.1, -0.5)

describe('throw_eye', () => {
  it('records the flight heading and reports a break when nothing drops', async () => {
    const log = createEyeLog()
    const { ctx } = throwScenario({ drops: false, step: NORTH_WEST_STEP })
    const result = await createThrowEyeSkill(log).run(ctx, {}, SIGNAL)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.out.broke).toBe(true)
    expect(result.out.diving).toBe(false)
    expect(result.out.yaw).toBeCloseTo(153.4, 0)
    expect(log.throws()).toHaveLength(1)
    expect(log.throws()[0]?.direction.x).toBeCloseTo(-0.447, 2)
  })

  it('refuses outside the Overworld and without eyes', async () => {
    const nether = throwScenario({ drops: false, step: NORTH_WEST_STEP })
    ;(nether.ctx.bot.game as { dimension: string }).dimension = 'the_nether'
    const skill = createThrowEyeSkill(createEyeLog())
    expect(await skill.run(nether.ctx, {}, SIGNAL)).toMatchObject({ ok: false, code: 'NO_PATH' })
    const empty = throwScenario({ drops: false, step: NORTH_WEST_STEP, eyes: 0 })
    expect(skill.preconditions(empty.ctx, {})).toEqual([{ need: 'ender_eye', count: 1 }])
    expect(await skill.run(empty.ctx, {}, SIGNAL)).toMatchObject({ ok: false, code: 'NO_MATERIAL' })
  })

  it('fails when the eye is never seen', async () => {
    const log = createEyeLog()
    const { ctx } = throwScenario({ drops: false, step: new Vec3(0, 0, 0) })
    const quiet = { ...ctx, bot: { ...ctx.bot, entities: {} } } as BodyContext
    expect(await createThrowEyeSkill(log).run(quiet, {}, SIGNAL)).toMatchObject({
      ok: false,
      code: 'INTERNAL',
    })
    expect(log.throws()).toHaveLength(0)
  })
})
