import { EventEmitter } from 'node:events'
import { Vec3 } from 'vec3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { succeeded } from '../../../contracts/index.js'
import type { BodyContext } from '../../context.js'
import { attachSurvivalReflexes, type SurvivalScheduler } from './reflexes.js'
import { hasSwordInInventory, holdBestSword } from './sword.js'

vi.mock('./eat.js', () => ({ isMealAvailable: vi.fn().mockReturnValue(false) }))
vi.mock('./equip-best.js', () => ({ hasArmorUpgrade: vi.fn().mockReturnValue(false) }))
vi.mock('./sleep.js', () => ({ canSleepHere: vi.fn().mockReturnValue(false) }))
vi.mock('./sword.js', () => ({ hasSwordInInventory: vi.fn(), holdBestSword: vi.fn() }))

type Bot = BodyContext['bot']
type Step = Parameters<SurvivalScheduler['submit']>[0]
const AIR = { name: 'air', boundingBox: 'empty' }
const STONE = { name: 'stone', boundingBox: 'block' }

function mob(id: number, name: string, x: number) {
  return { id, name, position: new Vec3(x, 65, 0.5), height: 2, isValid: true }
}

function fixture(options: { standDown?: () => boolean } = {}) {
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
  const submit = vi.fn<SurvivalScheduler['submit']>().mockReturnValue(new Promise(() => undefined))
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
    vi.mocked(hasSwordInInventory).mockReturnValue(true)
    vi.mocked(holdBestSword).mockResolvedValue(true)
  })

  it('fights a zombie that comes close, with the sword in hand', async () => {
    const f = fixture()
    f.bot.entities[4] = mob(4, 'zombie', 3)
    f.tick()
    expect(f.submit.mock.calls[0]?.[0].chain).toBe('danger')
    await runStep(f.submit.mock.calls[0]?.[0])
    expect(holdBestSword).toHaveBeenCalledOnce()
    expect(f.execute).toHaveBeenCalledExactlyOnceWith(
      { skill: 'fight', args: { id: 4 } },
      expect.any(AbortSignal),
    )
  })

  it('flees instead when it has no sword to hold', async () => {
    vi.mocked(holdBestSword).mockResolvedValue(false)
    const f = fixture()
    f.bot.entities[4] = mob(4, 'zombie', 3)
    f.tick()
    await runStep(f.submit.mock.calls[0]?.[0])
    expect(f.execute).toHaveBeenCalledExactlyOnceWith(
      { skill: 'flee', args: { from: { x: 3, y: 65, z: 0.5 } } },
      expect.any(AbortSignal),
    )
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
