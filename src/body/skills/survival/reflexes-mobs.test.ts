import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { failed, succeeded } from '../../../contracts/index.js'
import type { BodyContext } from '../../context.js'
import { attachSurvivalReflexes, type SurvivalScheduler } from './reflexes.js'
import { holdBestWeapon } from './weapon.js'

vi.mock('./eat.js', () => ({ isMealAvailable: vi.fn().mockReturnValue(false) }))
vi.mock('./equip-best.js', () => ({ hasArmorUpgrade: vi.fn().mockReturnValue(false) }))
vi.mock('./sleep.js', () => ({ canSleepHere: vi.fn().mockReturnValue(false) }))
vi.mock('./weapon.js', () => ({ holdBestWeapon: vi.fn() }))

type Bot = BodyContext['bot']
type Step = Parameters<SurvivalScheduler['submit']>[0]
const AIR = { name: 'air', boundingBox: 'empty' }
const STONE = { name: 'stone', boundingBox: 'block' }

function mob(id: number, name: string, x: number) {
  return { id, name, position: new Vec3(x, 65, 0.5), height: 2, isValid: true }
}

function fixture(options: { standDown?: () => boolean; runSteps?: boolean } = {}) {
  const events = new EventEmitter()
  const entity = {
    position: new Vec3(0.5, 65, 0.5),
    velocity: new Vec3(0, 0, 0),
    height: 1.8,
    onGround: true,
  }
  const entities: Record<number, ReturnType<typeof mob>> = {}
  const bot = Object.assign(events, {
    entity,
    entities,
    blockAt: (p: Vec3) => (Math.floor(p.y) < 65 ? STONE : AIR),
    world: { raycast: vi.fn().mockReturnValue(null) },
    game: { gameMode: 'survival', dimension: 'overworld' },
    health: 20,
    food: 20,
    oxygenLevel: 20,
    isSleeping: false,
  })
  let now = 10_000
  const ctx: BodyContext = {
    // The local EventEmitter provides the same tick and hurt inputs as a connected body.
    bot: bot as unknown as Bot,
    clock: { now: () => now, sleep: vi.fn() },
    record: vi.fn(),
    onPathError: vi.fn(),
  }
  const submit = vi.fn<SurvivalScheduler['submit']>()
  // A step either waits forever (the test runs it by hand) or runs at once like the body's scheduler would.
  submit.mockImplementation((step) =>
    options.runSteps ? step.run(step.signal) : new Promise(() => undefined),
  )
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
    hurt: () => events.emit('entityHurt', entity),
  }
}

async function runStep(step: Step | undefined) {
  if (!step) throw new Error('Expected a submitted reflex')
  return step.run(new AbortController().signal)
}

describe('mob reflexes', () => {
  beforeEach(() => {
    vi.mocked(holdBestWeapon).mockResolvedValue('sword')
  })

  it('fights a zombie that comes close, with the sword in hand', async () => {
    const f = fixture()
    f.bot.entities[4] = mob(4, 'zombie', 3)
    f.tick()
    expect(f.submit.mock.calls[0]?.[0].chain).toBe('danger')
    await runStep(f.submit.mock.calls[0]?.[0])
    expect(holdBestWeapon).toHaveBeenCalledOnce()
    expect(f.execute).toHaveBeenCalledExactlyOnceWith(
      { skill: 'fight', args: { id: 4 } },
      expect.any(AbortSignal),
    )
  })

  it('brawls with whatever is in hand when it has no sword', async () => {
    vi.mocked(holdBestWeapon).mockResolvedValue('hands')
    const f = fixture()
    f.bot.entities[4] = mob(4, 'zombie', 3)
    f.tick()
    await runStep(f.submit.mock.calls[0]?.[0])
    expect(f.execute).toHaveBeenCalledExactlyOnceWith(
      { skill: 'brawl', args: { id: 4 } },
      expect.any(AbortSignal),
    )
  })

  it('does not retry a flight that failed: it fights instead and leaves flee alone for the back-off', async () => {
    const f = fixture({ runSteps: true })
    f.bot.entities[4] = mob(4, 'creeper', 3)
    f.execute.mockImplementation(({ skill }) =>
      Promise.resolve(
        skill === 'flee'
          ? failed('NO_PATH', 'Could not reach known safe footing nearby', 0)
          : succeeded(undefined, 0),
      ),
    )
    const skills = () => f.execute.mock.calls.map(([action]) => action.skill)
    for (let i = 0; i < 8; i++) {
      f.tick()
      await new Promise<void>((resolve) => setImmediate(resolve))
      f.advance(300)
    }
    expect(skills().filter((s) => s === 'flee')).toHaveLength(1)
    expect(skills().slice(0, 2)).toEqual(['flee', 'fight'])
    f.advance(5_000)
    f.tick()
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(skills().filter((s) => s === 'flee')).toHaveLength(2)
  })

  it('runs instead when fighting fails, rather than swinging at a mob it cannot reach', async () => {
    const f = fixture({ runSteps: true })
    f.bot.entities[4] = mob(4, 'zombie', 3)
    f.execute.mockResolvedValueOnce(failed('NO_PATH', 'Could not approach the selected target', 0))
    f.tick()
    await new Promise<void>((resolve) => setImmediate(resolve))
    f.advance(300)
    f.tick()
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(f.execute.mock.calls.map(([action]) => action.skill)).toEqual(['fight', 'flee'])
  })

  it('stops running from a mob that keeps up and turns on it', async () => {
    const f = fixture({ runSteps: true })
    f.bot.entities[4] = mob(4, 'creeper', 3)
    for (let i = 0; i < 4; i++) {
      f.tick()
      await new Promise<void>((resolve) => setImmediate(resolve))
      f.advance(300)
    }
    expect(f.execute.mock.calls.map(([action]) => action.skill)).toEqual(['flee', 'flee', 'fight', 'fight'])
  })

  it('goes for a skeleton shooting from range after being hurt, but ignores it before', async () => {
    const f = fixture()
    f.bot.entities[9] = mob(9, 'skeleton', 14)
    f.tick()
    expect(f.submit).not.toHaveBeenCalled()
    f.hurt()
    f.tick()
    await runStep(f.submit.mock.calls[0]?.[0])
    expect(f.execute).toHaveBeenCalledExactlyOnceWith(
      { skill: 'fight', args: { id: 9 } },
      expect.any(AbortSignal),
    )
    f.advance(10_000)
    f.submit.mockClear()
    f.tick()
    expect(f.submit).not.toHaveBeenCalled()
  })

  it('leaves mobs to a skill that defends itself, and stays off in the End', () => {
    const f = fixture({ standDown: () => true })
    f.bot.entities[4] = mob(4, 'zombie', 3)
    f.tick()
    expect(f.submit).not.toHaveBeenCalled()

    const end = fixture()
    end.bot.entities[4] = mob(4, 'zombie', 3)
    end.bot.game.dimension = 'the_end'
    end.tick()
    expect(end.submit).not.toHaveBeenCalled()
  })
})
