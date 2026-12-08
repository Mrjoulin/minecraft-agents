import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { failed, succeeded } from '../../../contracts/index.js'
import type { BodyContext } from '../../context.js'
import { FAIL_BACKOFF_MS } from './reaction-log.js'
import { attachSurvivalReflexes, type ReflexOptions, type SurvivalScheduler } from './reflexes.js'

vi.mock('./eat.js', () => ({ isMealAvailable: vi.fn().mockReturnValue(false) }))
vi.mock('./equip-best.js', () => ({ hasArmorUpgrade: vi.fn().mockReturnValue(false) }))
vi.mock('./sleep.js', () => ({ canSleepHere: vi.fn().mockReturnValue(false) }))

type Bot = BodyContext['bot']
type Step = Parameters<SurvivalScheduler['submit']>[0]
const AIR = { name: 'air', boundingBox: 'empty' }
const STONE = { name: 'stone', boundingBox: 'block' }
const WATER = { name: 'water', boundingBox: 'empty' }
/** Deep pond: water at the bot's body cells (y 65 and 66), stone below. */
const POND = (p: Vec3) => (p.y < 65 ? STONE : p.y <= 66 ? WATER : AIR)
const SHORE = (p: Vec3) => (p.y < 64 ? STONE : AIR)

function mob(id: number, name: string, x: number) {
  return { id, name, position: new Vec3(x, 65, 0.5), height: 2, isValid: true }
}

function fixture(options: ReflexOptions & { runSteps?: boolean } = {}) {
  const events = new EventEmitter()
  const entity = {
    position: new Vec3(0.5, 65, 0.5),
    velocity: new Vec3(0, 0, 0),
    height: 1.8,
    onGround: false,
  }
  const entities: Record<number, ReturnType<typeof mob>> = {}
  const bot = Object.assign(events, {
    entity,
    entities,
    blockAt: (p: Vec3) => POND(p),
    world: { raycast: vi.fn().mockReturnValue(null) },
    game: { gameMode: 'survival', dimension: 'overworld' },
    health: 20,
    food: 20,
    oxygenLevel: 10,
    isSleeping: false,
  })
  let now = 10_000
  const ctx: BodyContext = {
    // The local EventEmitter provides the same tick and cancellation inputs as a connected body.
    bot: bot as unknown as Bot,
    clock: { now: () => now, sleep: vi.fn() },
    record: vi.fn(),
    onPathError: vi.fn(),
  }
  const submit = vi.fn<SurvivalScheduler['submit']>()
  // A step either waits forever (the test runs it by hand) or runs at once like the body's scheduler would.
  submit.mockImplementation((step) => {
    if (options.runSteps) return step.run(step.signal)
    return new Promise((resolve) => {
      step.signal.addEventListener(
        'abort',
        () => {
          resolve(failed('CANCELLED', 'fixture closed', 0))
        },
        { once: true },
      )
    })
  })
  const execute = vi.fn<SurvivalScheduler['execute']>().mockResolvedValue(succeeded(undefined, 0))
  const controller = attachSurvivalReflexes(ctx, { submit, execute }, options)
  return {
    ...controller,
    bot,
    entity,
    submit,
    execute,
    advance: (ms: number) => {
      now += ms
    },
    tick: () => events.emit('physicsTick'),
    surface: () => {
      bot.blockAt = SHORE
      entity.position = new Vec3(0.5, 64, 0.5)
      entity.onGround = true
      bot.oxygenLevel = 20
    },
  }
}

async function runStep(step: Step | undefined) {
  if (!step) throw new Error('Expected a submitted reflex')
  return step.run(new AbortController().signal)
}

describe('water reflexes', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('offers swim_out on the danger chain while the bot is low on air underwater', async () => {
    const f = fixture()
    try {
      f.tick()
      expect(f.submit).toHaveBeenCalledOnce()
      expect(f.submit.mock.calls[0]?.[0].chain).toBe('danger')
      await runStep(f.submit.mock.calls[0]?.[0])
      expect(f.execute).toHaveBeenCalledExactlyOnceWith(
        { skill: 'swim_out', args: {} },
        expect.any(AbortSignal),
      )
    } finally {
      await f.close()
    }
  })

  it('leaves a submerged bot with full air alone, and a surfaced bot alone', async () => {
    const fresh = fixture()
    try {
      fresh.bot.oxygenLevel = 20
      fresh.tick()
      expect(fresh.submit).not.toHaveBeenCalled()

      fresh.bot.oxygenLevel = 10
      fresh.tick()
      expect(fresh.submit).toHaveBeenCalledOnce()
      fresh.surface()
      fresh.submit.mockClear()
      fresh.tick()
      fresh.tick()
      expect(fresh.submit).not.toHaveBeenCalled()
    } finally {
      await fresh.close()
    }
  })

  it('swims out before it answers a mob in the water', async () => {
    const f = fixture({ runSteps: true })
    f.bot.entities[4] = mob(4, 'zombie', 3)
    try {
      f.tick()
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(f.execute.mock.calls.map(([action]) => action.skill)).toEqual(['swim_out'])
    } finally {
      await f.close()
    }
  })

  it('backs off after a failed swim instead of retrying at once', async () => {
    const f = fixture({ runSteps: true })
    f.execute.mockResolvedValue(failed('TIMEOUT', 'No dry footing reached within the swim budget', 0))
    const skills = () => f.execute.mock.calls.map(([action]) => action.skill)
    try {
      f.tick()
      await new Promise<void>((resolve) => setImmediate(resolve))
      f.tick()
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(skills()).toEqual(['swim_out'])
      f.advance(FAIL_BACKOFF_MS + 1)
      f.tick()
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(skills()).toEqual(['swim_out', 'swim_out'])
    } finally {
      await f.close()
    }
  })
})
