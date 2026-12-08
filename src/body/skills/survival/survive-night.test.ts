import { EventEmitter } from 'node:events'
import minecraftData from 'minecraft-data'
import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import { systemClock } from '../../../runtime/index.js'
import type { Block, BodyContext } from '../../context.js'
import { surviveNightSkill } from './index.js'

const START = new Vec3(0, 64, 0)
const EMPTY = { name: 'air', boundingBox: 'empty', shapes: [] }
const SOLID = { name: 'stone', boundingBox: 'block', shapes: [[0, 0, 0, 1, 1, 1]] }

type Shape = { name: string; boundingBox: string; shapes: number[][] }

function fixture(refuge = START, start = START, hasBed = false) {
  const events = new EventEmitter()
  const entity = { position: start.clone(), velocity: new Vec3(0, 0, 0), onGround: true, height: 1.8 }
  const original = { canDig: true }
  let movements: unknown = original
  type Goal = { x: number; y: number; z: number }
  let goal: Goal | null = null
  const goto = vi.fn((next: Goal) => {
    goal = next
    entity.position = new Vec3(next.x + 0.5, next.y, next.z + 0.5)
    goal = null
    return Promise.resolve()
  })
  const setGoal = vi.fn((next: Goal | null) => {
    goal = next
  })
  const pathfinder = {
    get goal() {
      return goal
    },
    get movements() {
      return movements
    },
    setMovements(next: unknown) {
      movements = next
    },
    goto,
    setGoal,
  }
  const bed = {
    name: 'red_bed',
    position: START.offset(1, 0, 0),
    getProperties: () => ({ occupied: false }),
  }
  let sheltered = true
  const blockAt = (pos: Vec3): Shape | typeof bed => {
    if (hasBed && pos.equals(bed.position)) return bed
    if (pos.y === 63) return SOLID
    if (!sheltered) return EMPTY
    if (pos.equals(refuge.offset(0, 2, 0))) return SOLID
    if (pos.y === refuge.y || pos.y === refuge.y + 1) {
      const neighbour = pos.offset(0, refuge.y - pos.y, 0)
      if (
        neighbour.equals(refuge.offset(-1, 0, 0)) ||
        neighbour.equals(refuge.offset(0, 0, -1)) ||
        neighbour.equals(refuge.offset(0, 0, 1))
      )
        return SOLID
    }
    return EMPTY
  }
  const bot = Object.assign(events, {
    entity,
    entities: {},
    health: 20,
    registry: minecraftData('1.21.4'),
    game: { dimension: 'overworld' },
    time: { day: 0, timeOfDay: 15_000, isDay: false },
    isRaining: false,
    thunderState: 0,
    isSleeping: false,
    getControlState: () => false,
    currentWindow: null,
    inventory: { items: () => [], selectedItem: null },
    isABed: (block: Block) => block.name.endsWith('_bed'),
    findBlocks: () => (hasBed ? [bed.position] : []),
    blockAt,
    canSeeBlock: () => true,
    pathfinder,
    lookAt: vi.fn<Bot['lookAt']>().mockResolvedValue(undefined),
    activateBlock: vi.fn<Bot['activateBlock']>().mockImplementation(() => {
      bot.isSleeping = true
      bot.emit('sleep')
      return Promise.resolve()
    }),
    wake: vi.fn<Bot['wake']>().mockImplementation(() => {
      bot.isSleeping = false
      bot.emit('wake')
      return Promise.resolve()
    }),
  })
  const sleep = vi.fn<(ms: number) => Promise<void>>().mockImplementation((ms) => systemClock.sleep(ms))
  const ctx: BodyContext = {
    // The test double exposes only the client's position, terrain, and observed clock and sleep events.
    bot: bot as unknown as Bot,
    clock: { now: () => systemClock.now(), sleep },
    record: vi.fn(),
    onPathError: vi.fn(),
  }
  const dawn = () => {
    bot.time.day += 1
    bot.time.timeOfDay = 0
    bot.time.isDay = true
  }
  return {
    ctx,
    bot,
    sleep,
    goto,
    setGoal,
    original,
    dawn,
    removeRoof: () => {
      sheltered = false
    },
  }
}

const signal = () => new AbortController().signal

describe('survive_night', () => {
  it('uses the real bed operation and needs observed dawn as well as waking', async () => {
    const test = fixture(START, START, true)
    const complete = vi.fn()
    const pending = surviveNightSkill.run(test.ctx, {}, signal()).then(complete)
    await vi.waitFor(() => {
      expect(test.bot.activateBlock).toHaveBeenCalledOnce()
    })
    test.bot.isSleeping = false
    test.bot.emit('wake')
    await vi.waitFor(() => {
      expect(test.sleep).toHaveBeenCalled()
    })
    expect(complete).not.toHaveBeenCalled()
    test.dawn()
    await pending
    expect(complete).toHaveBeenCalledWith(expect.objectContaining({ ok: true }))
  })

  it('starts on daylight, shelters throughout the next night, and returns at the following dawn', async () => {
    const test = fixture()
    test.bot.time.timeOfDay = 0
    test.bot.time.isDay = true
    test.sleep
      .mockImplementationOnce(() => {
        test.bot.time.timeOfDay = 15_000
        test.bot.time.isDay = false
        return Promise.resolve()
      })
      .mockImplementationOnce(() => {
        test.bot.time.timeOfDay = 23_500
        return Promise.resolve()
      })
      .mockImplementationOnce(() => {
        test.dawn()
        return Promise.resolve()
      })
    await expect(surviveNightSkill.run(test.ctx, {}, signal())).resolves.toMatchObject({
      ok: true,
      out: { method: 'shelter', day: 1 },
    })
    expect(test.sleep).toHaveBeenCalledTimes(3)
    expect(test.goto).not.toHaveBeenCalled()
  })

  it('refuses to wait outdoors when there is no bed or observed refuge, naming the blocks it lacks', async () => {
    const test = fixture()
    test.removeRoof()
    await expect(surviveNightSkill.run(test.ctx, {}, signal())).resolves.toMatchObject({
      ok: false,
      code: 'NO_MATERIAL',
      detail: expect.stringContaining('8 dirt, cobblestone, stone or planks') as unknown,
    })
    expect(test.sleep).not.toHaveBeenCalled()
    expect(test.goto).not.toHaveBeenCalled()
  })

  it('takes a short non-destructive path to roof and walls before waiting', async () => {
    const test = fixture(START.offset(-4, 0, 0))
    const walking = test.goto.getMockImplementation()
    test.goto.mockImplementationOnce((goal) => {
      expect(test.bot.pathfinder.movements).toMatchObject({
        canDig: false,
        allowParkour: false,
        scafoldingBlocks: [],
      })
      return walking?.(goal) ?? Promise.resolve()
    })
    test.sleep.mockImplementationOnce(() => {
      test.dawn()
      return Promise.resolve()
    })
    await expect(surviveNightSkill.run(test.ctx, {}, signal())).resolves.toMatchObject({
      ok: true,
      out: { method: 'shelter', day: 1 },
    })
    expect(test.goto.mock.calls.at(0)?.[0]).toMatchObject({ x: -4, y: 64, z: 0 })
    expect(test.bot.pathfinder.movements).toBe(test.original)
    expect(test.bot.pathfinder.goal).toBeNull()
  })

  it('fails when shelter is lost before dawn', async () => {
    const test = fixture()
    test.sleep.mockImplementationOnce(() => {
      test.removeRoof()
      return Promise.resolve()
    })
    await expect(surviveNightSkill.run(test.ctx, {}, signal())).resolves.toMatchObject({
      ok: false,
      code: 'DANGER',
    })
  })

  it('does not clear another movement goal when the refuge walk is cancelled', async () => {
    const test = fixture(START.offset(-4, 0, 0))
    const replacement = { x: 8, y: 64, z: 0 }
    let release: () => void = () => undefined
    test.goto.mockImplementationOnce((goal) => {
      test.setGoal(goal)
      return new Promise<void>((resolve) => {
        release = resolve
      })
    })
    const controller = new AbortController()
    const pending = surviveNightSkill.run(test.ctx, {}, controller.signal)
    try {
      expect(test.goto).toHaveBeenCalledOnce()
      test.setGoal(replacement)
      controller.abort()
      await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
      expect(test.bot.pathfinder.goal).toBe(replacement)
      expect(test.setGoal).not.toHaveBeenCalledWith(null)
    } finally {
      release()
    }
  })

  it('times out when dawn is not observed even if a clock wait is stuck', async () => {
    vi.useFakeTimers()
    try {
      const test = fixture()
      test.sleep.mockImplementationOnce(() => new Promise<void>(() => undefined))
      const pending = surviveNightSkill.run(test.ctx, {}, signal())
      await vi.advanceTimersByTimeAsync(25 * 60_000)
      await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
