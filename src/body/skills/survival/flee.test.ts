import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import { systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { fleeSkill } from './index.js'

const START = new Vec3(0, 64, 0)
const AIR = { name: 'air', boundingBox: 'empty' }
const STONE = { name: 'stone', boundingBox: 'block' }
const LAVA = { name: 'lava', boundingBox: 'empty' }

type Goal = { readonly x: number; readonly y: number; readonly z: number }
type Cell = { readonly name: string; readonly boundingBox: string } | null

function fixture(terrain: (point: Vec3) => Cell) {
  const entity = { position: START.clone() }
  let goal: Goal | null = null
  const goto = vi.fn((next: Goal) => {
    goal = next
    entity.position = new Vec3(next.x + 0.5, next.y, next.z + 0.5)
    return Promise.resolve()
  })
  const setGoal = vi.fn((next: Goal | null) => {
    goal = next
  })
  const bot = {
    blockAt: terrain,
    entity,
    pathfinder: {
      get goal() {
        return goal
      },
      goto,
      setGoal,
    },
  }
  const ctx: BodyContext = {
    // The test double exposes the pathfinder and nearby block data used by the skill.
    bot: bot as unknown as Bot,
    clock: systemClock,
    record: (kind, data) => ({ ...data, kind, t: 0 }),
    onPathError: vi.fn(),
  }
  return { ctx, bot, goto, setGoal }
}

function plateau(point: Vec3): Cell {
  return point.y === 63 ? STONE : AIR
}

describe('flee', () => {
  it('moves away from a threat without selecting lava or unsupported ground', async () => {
    const { ctx, goto } = fixture((point) => {
      if (point.z !== 0) return null
      if (point.x === -4 && point.y === 64) return LAVA
      if (point.x === -6 && point.y === 63) return AIR
      if (point.x === -8) return plateau(point)
      return point.x === 0 || point.x === 4 ? plateau(point) : null
    })
    const threat = { x: 2, y: 64, z: 0 }
    await expect(fleeSkill.run(ctx, { from: threat }, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
      out: { position: { x: -7.5 } },
    })
    expect(goto).toHaveBeenCalledOnce()
    expect(goto.mock.calls[0]?.[0]).toMatchObject({ x: -8, y: 64 })
  })

  it('refuses to move when there is no known safe support', async () => {
    const { ctx, goto } = fixture((point) => (point.x < 0 ? null : AIR))
    await expect(fleeSkill.run(ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'NO_PATH',
    })
    expect(goto).not.toHaveBeenCalled()
  })

  it('does not report success when the path returns before reaching the refuge', async () => {
    const { ctx, goto } = fixture(plateau)
    goto.mockResolvedValue(undefined)
    await expect(fleeSkill.run(ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'NO_PATH',
    })
  })

  it('clears only its own goal when aborted', async () => {
    const { ctx, goto, setGoal } = fixture(plateau)
    let entered: () => void = () => undefined
    let release: () => void = () => undefined
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    goto.mockImplementationOnce((goal) => {
      setGoal(goal)
      entered()
      return new Promise<void>((resolve) => {
        release = resolve
      })
    })
    const controller = new AbortController()
    const pending = fleeSkill.run(ctx, {}, controller.signal)
    await started
    try {
      controller.abort()
      expect(setGoal).toHaveBeenLastCalledWith(null)
      const replacement = { x: 2, y: 64, z: 3 }
      setGoal(replacement)
      await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
      expect(setGoal).toHaveBeenLastCalledWith(replacement)
    } finally {
      release()
    }
  })
})
