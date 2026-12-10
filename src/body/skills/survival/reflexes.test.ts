import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { failed, succeeded } from '../../../contracts/index.js'
import type { BodyContext } from '../../context.js'
import { attachSurvivalReflexes, type SurvivalScheduler } from './reflexes.js'
import { isMealAvailable } from './eat.js'
import { hasArmorUpgrade } from './equip-best.js'
import { canSleepHere } from './sleep.js'

vi.mock('./eat.js', () => ({ isMealAvailable: vi.fn() }))
vi.mock('./equip-best.js', () => ({ hasArmorUpgrade: vi.fn() }))
vi.mock('./sleep.js', () => ({ canSleepHere: vi.fn() }))

type Bot = BodyContext['bot']
type Step = Parameters<SurvivalScheduler['submit']>[0]

function fixture() {
  const events = new EventEmitter()
  const bot = Object.assign(events, {
    entity: { position: new Vec3(0.5, 65, 0.5), velocity: new Vec3(0, 0, 0), height: 1.8, onGround: true },
    entities: {},
    blockAt: vi.fn().mockReturnValue({ name: 'air' }),
    world: { raycast: vi.fn().mockReturnValue(null) },
    game: { gameMode: 'survival', dimension: 'overworld' },
    health: 20,
    food: 20,
    oxygenLevel: 20,
    isSleeping: false,
  })
  let now = 0
  const ctx: BodyContext = {
    // The local EventEmitter provides the same tick and cancellation inputs as a connected body.
    bot: bot as unknown as Bot,
    clock: { now: () => now, sleep: vi.fn() },
    record: vi.fn(),
    onPathError: vi.fn(),
  }
  const submit = vi.fn<SurvivalScheduler['submit']>()
  submit.mockImplementation(
    ({ signal }) =>
      new Promise((resolve) => {
        signal.addEventListener(
          'abort',
          () => {
            resolve(failed('CANCELLED', 'fixture closed', 0))
          },
          { once: true },
        )
      }),
  )
  const execute = vi.fn<SurvivalScheduler['execute']>().mockResolvedValue(succeeded(undefined, 0))
  const controller = attachSurvivalReflexes(ctx, { submit, execute })
  return {
    ...controller,
    bot,
    submit,
    execute,
    advance: (ms: number) => {
      now += ms
    },
    tick: () => events.emit('physicsTick'),
  }
}

function run(step: Step | undefined) {
  if (!step) throw new Error('Expected a submitted reflex')
  return step.run(new AbortController().signal)
}

describe('survival reflexes', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('queues a ready sleep once and cancels its request on close', async () => {
    const f = fixture()
    vi.mocked(canSleepHere).mockReturnValue(true)
    try {
      f.tick()
      f.tick()
      expect(f.submit).toHaveBeenCalledOnce()
      expect(f.submit.mock.calls[0]?.[0].chain).toBe('needs')
      await run(f.submit.mock.calls[0]?.[0])
      expect(f.execute).toHaveBeenCalledExactlyOnceWith({ skill: 'sleep', args: {} }, expect.any(AbortSignal))
    } finally {
      await f.close()
    }
    expect(f.submit.mock.calls[0]?.[0].signal.aborted).toBe(true)
    expect(f.bot.listenerCount('physicsTick')).toBe(0)
  })

  it('requests immediate danger handling even while needs work is pending and rechecks replaced work', async () => {
    const f = fixture()
    f.bot.food = 15
    vi.mocked(isMealAvailable).mockReturnValue(true)
    try {
      f.tick()
      f.bot.blockAt.mockReturnValue({ name: 'lava' })
      f.tick()
      f.tick()
      const [need, danger] = f.submit.mock.calls.map(([step]) => step)
      expect([need?.chain, danger?.chain]).toEqual(['needs', 'danger'])
      expect(f.submit).toHaveBeenCalledTimes(2)
      await run(need)
      expect(f.execute).not.toHaveBeenCalled()
      await run(danger)
      expect(f.execute).toHaveBeenCalledExactlyOnceWith(
        { skill: 'flee', args: { from: { x: 0.5, y: 65.5, z: 0.5 } }, terrain: 'lava' },
        expect.any(AbortSignal),
      )
    } finally {
      await f.close()
    }
  })

  it('uses the danger chain for a meal at low health and the needs chain for an upgrade', async () => {
    const f = fixture()
    vi.mocked(isMealAvailable).mockReturnValue(true)
    vi.mocked(hasArmorUpgrade).mockReturnValue(true)
    try {
      f.bot.health = 5
      f.bot.food = 19
      f.tick()
      await run(f.submit.mock.calls[0]?.[0])
      expect(f.submit.mock.calls[0]?.[0].chain).toBe('danger')
      expect(f.execute).toHaveBeenCalledExactlyOnceWith({ skill: 'eat', args: {} }, expect.any(AbortSignal))
    } finally {
      await f.close()
    }

    const ready = fixture()
    try {
      ready.tick()
      await run(ready.submit.mock.calls[0]?.[0])
      expect(ready.submit.mock.calls[0]?.[0].chain).toBe('needs')
      expect(ready.execute).toHaveBeenCalledExactlyOnceWith(
        { skill: 'equip_best', args: {} },
        expect.any(AbortSignal),
      )
    } finally {
      await ready.close()
    }
  })

  it('backs off after a failed request and leaves spectator controls alone', async () => {
    const f = fixture()
    vi.mocked(canSleepHere).mockReturnValue(true)
    f.submit.mockResolvedValue(failed('DANGER', 'Nearby monsters', 0))
    try {
      f.bot.game.gameMode = 'spectator'
      f.tick()
      expect(f.submit).not.toHaveBeenCalled()
      f.bot.game.gameMode = 'survival'
      f.tick()
      await new Promise<void>((resolve) => setImmediate(resolve))
      f.tick()
      expect(f.submit).toHaveBeenCalledOnce()
      f.advance(10_000)
      f.tick()
      expect(f.submit).toHaveBeenCalledTimes(2)
    } finally {
      await f.close()
    }
  })
})
