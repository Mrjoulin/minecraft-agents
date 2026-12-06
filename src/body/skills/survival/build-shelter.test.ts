import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import type { BodyContext } from '../../context.js'
import { surviveNightSkill } from './index.js'

const FOOT = new Vec3(0, 64, 0)
const AIR = { name: 'air', boundingBox: 'empty', shapes: [] }
const STONE = { name: 'stone', boundingBox: 'block', shapes: [[0, 0, 0, 1, 1, 1]] }
const MATERIAL = { name: 'cobblestone', count: 8 }

function openTerrain(items = [MATERIAL]) {
  const changes = new Map<string, typeof STONE>()
  const blockAt = (position: Vec3) => ({
    ...(changes.get(position.toString()) ?? (position.y === FOOT.y - 1 ? STONE : AIR)),
    position,
  })
  const place = vi.fn((ref: { position: Vec3 }, face: Vec3) => {
    const target = ref.position.plus(face)
    expect(blockAt(target).name).toBe('air')
    expect(blockAt(ref.position).boundingBox).toBe('block')
    changes.set(target.toString(), { ...STONE, name: MATERIAL.name })
    return Promise.resolve()
  })
  const setGoal = vi.fn()
  const bot = {
    entity: {
      position: FOOT.offset(0.5, 0, 0.5),
      velocity: new Vec3(0, 0, 0),
      width: 0.6,
      height: 1.8,
      onGround: true,
    },
    entities: {},
    health: 20,
    game: { dimension: 'overworld' },
    pathfinder: { goal: null as object | null, setGoal },
    time: { day: 0, timeOfDay: 15_000, isDay: false },
    findBlocks: () => [],
    getControlState: () => false,
    currentWindow: null,
    inventory: { items: () => items, selectedItem: null },
    heldItem: null as typeof MATERIAL | null,
    equip: vi.fn((item: typeof MATERIAL) => {
      bot.heldItem = item
      return Promise.resolve()
    }),
    _placeBlockWithOptions: place,
    blockAt,
  }
  const sleep = vi.fn(() => {
    bot.time = { day: 1, timeOfDay: 0, isDay: true }
    return Promise.resolve()
  })
  const ctx: BodyContext = {
    bot: bot as unknown as BodyContext['bot'],
    clock: { now: () => 0, sleep },
    record: vi.fn(),
    onPathError: vi.fn(),
  }
  const controller = new AbortController()
  return {
    bot,
    place,
    setGoal,
    sleep,
    changes,
    blockAt,
    controller,
    run: () => surviveNightSkill.run(ctx, {}, controller.signal),
  }
}

describe('survive_night on open terrain', () => {
  it('builds supported full cover with carried blocks and an open route, then observes dawn', async () => {
    const trial = openTerrain()
    await expect(trial.run()).resolves.toMatchObject({
      ok: true,
      out: { method: 'shelter', day: 1 },
    })
    expect(trial.bot.equip).toHaveBeenCalledOnce()
    expect(trial.place).toHaveBeenCalledTimes(8)
    expect(trial.blockAt(FOOT.offset(0, 2, 0)).name).toBe('cobblestone')
    const sides = [FOOT.offset(1, 0, 0), FOOT.offset(-1, 0, 0), FOOT.offset(0, 0, 1), FOOT.offset(0, 0, -1)]
    const opens = sides.filter((side) => trial.blockAt(side).name === 'air')
    expect(opens).toHaveLength(1)
    for (const open of opens) {
      expect(trial.blockAt(open.offset(0, 1, 0)).name).toBe('air')
      const beyond = open.plus(open.minus(FOOT))
      expect(trial.blockAt(beyond).name).toBe('air')
      expect(trial.blockAt(beyond.offset(0, 1, 0)).name).toBe('air')
    }
    expect(trial.setGoal).not.toHaveBeenCalled()
  })

  it('declines unsuitable or insufficient carried blocks without touching the world', async () => {
    for (const items of [[{ name: 'sand', count: 64 }], [{ name: 'cobblestone', count: 7 }]]) {
      const trial = openTerrain(items)
      await expect(trial.run()).resolves.toMatchObject({ ok: false })
      expect(trial.bot.equip).not.toHaveBeenCalled()
      expect(trial.place).not.toHaveBeenCalled()
      expect(trial.sleep).not.toHaveBeenCalled()
    }
  })

  it('does not build if each entrance would lead to a drop', async () => {
    const trial = openTerrain()
    for (const [x, z] of [
      [2, 0],
      [-2, 0],
      [0, 2],
      [0, -2],
    ] as const) {
      trial.changes.set(FOOT.offset(x, -1, z).toString(), AIR)
    }
    await expect(trial.run()).resolves.toMatchObject({ ok: false, code: 'NO_PATH' })
    expect(trial.bot.equip).not.toHaveBeenCalled()
    expect(trial.place).not.toHaveBeenCalled()
  })

  it('does not place any blocks if cancellation happens while equipping', async () => {
    const trial = openTerrain()
    let acknowledge: () => void = () => undefined
    trial.bot.equip.mockImplementationOnce(
      (item) =>
        new Promise<void>((resolve) => {
          acknowledge = () => {
            trial.bot.heldItem = item
            resolve()
          }
        }),
    )
    const pending = trial.run()
    await vi.waitFor(() => {
      expect(trial.bot.equip).toHaveBeenCalledOnce()
    })
    trial.controller.abort()
    acknowledge()
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(trial.place).not.toHaveBeenCalled()
  })

  it('avoids building into newly occupied cells and leaves earlier placements intact', async () => {
    const trial = openTerrain()
    const original = trial.place.getMockImplementation()
    trial.place.mockImplementationOnce(async (ref, face) => {
      await original?.(ref, face)
      const nowOccupied = ref.position.plus(face).offset(0, 1, 0)
      trial.changes.set(nowOccupied.toString(), { ...STONE, name: 'stone_bricks' })
    })
    await expect(trial.run()).resolves.toMatchObject({ ok: false })
    expect(trial.place).toHaveBeenCalledOnce()
    expect([...trial.changes.values()].map(({ name }) => name)).toEqual(['cobblestone', 'stone_bricks'])
    expect(trial.sleep).not.toHaveBeenCalled()
  })

  it('stops issuing placements when another path takes control during acknowledgement', async () => {
    const trial = openTerrain()
    const replacement = { x: 8, y: 64, z: 0 }
    const original = trial.place.getMockImplementation()
    trial.place.mockImplementationOnce(async (ref, face) => {
      await original?.(ref, face)
      trial.bot.pathfinder.goal = replacement
    })
    await expect(trial.run()).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(trial.place).toHaveBeenCalledOnce()
    expect(trial.setGoal).not.toHaveBeenCalled()
    expect(trial.bot.pathfinder.goal).toBe(replacement)
  })

  it('does not send more placements after aborting an acknowledged block', async () => {
    const trial = openTerrain()
    const original = trial.place.getMockImplementation()
    trial.place.mockImplementationOnce(async (ref, face) => {
      await original?.(ref, face)
      trial.controller.abort()
    })
    await expect(trial.run()).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(trial.place).toHaveBeenCalledOnce()
    expect(trial.changes.size).toBe(1)
    expect(trial.sleep).not.toHaveBeenCalled()
  })

  it('does not accept an acknowledgement that leaves the target empty', async () => {
    const trial = openTerrain()
    trial.place.mockResolvedValueOnce(undefined)
    await expect(trial.run()).resolves.toMatchObject({ ok: false })
    expect(trial.place).toHaveBeenCalledOnce()
    expect(trial.sleep).not.toHaveBeenCalled()
  })

  it('bounds a stuck placement acknowledgement and stops construction', async () => {
    vi.useFakeTimers()
    try {
      const trial = openTerrain()
      trial.place.mockImplementationOnce(() => new Promise<void>(() => undefined))
      const pending = trial.run()
      await vi.advanceTimersByTimeAsync(5_500)
      await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
      expect(trial.place).toHaveBeenCalledOnce()
      expect(trial.sleep).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports danger when the new refuge loses its exit while waiting', async () => {
    const trial = openTerrain()
    trial.sleep.mockImplementationOnce(() => {
      const side = [
        FOOT.offset(1, 0, 0),
        FOOT.offset(-1, 0, 0),
        FOOT.offset(0, 0, 1),
        FOOT.offset(0, 0, -1),
      ].find((foot) => trial.blockAt(foot).name === 'air')
      expect(side).toBeDefined()
      if (side) trial.changes.set(side.toString(), STONE)
      return Promise.resolve()
    })
    await expect(trial.run()).resolves.toMatchObject({ ok: false, code: 'DANGER' })
    expect(trial.place).toHaveBeenCalledTimes(8)
  })

  it('keeps a replacement goal intact after the shelter is complete', async () => {
    const trial = openTerrain()
    const replacement = { x: 8, y: 64, z: 0 }
    trial.sleep.mockImplementationOnce(() => {
      trial.bot.pathfinder.goal = replacement
      return Promise.resolve()
    })
    await expect(trial.run()).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(trial.place).toHaveBeenCalledTimes(8)
    expect(trial.setGoal).not.toHaveBeenCalled()
    expect(trial.bot.pathfinder.goal).toBe(replacement)
  })
})
