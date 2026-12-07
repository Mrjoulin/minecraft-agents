import { EventEmitter } from 'node:events'
import minecraftData from 'minecraft-data'
import type { Bot } from 'mineflayer'
import { describe, expect, it, vi } from 'vitest'
import { position, systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { goNear, holdNear } from './movement.js'

function makeMovementContext(dimension = 'overworld') {
  let goal: unknown = null
  let rejectWalk: (reason: Error) => void = () => undefined
  const pathfinder = {
    movements: {},
    setMovements(next: object) {
      this.movements = next
    },
    get goal() {
      return goal
    },
    goto: vi.fn((next: unknown) => {
      goal = next
      return new Promise<void>((_, reject) => {
        rejectWalk = reject
      })
    }),
    setGoal: vi.fn((next: unknown) => {
      goal = next
    }),
  }
  const bot = Object.assign(new EventEmitter(), {
    username: 'Tester',
    game: { dimension },
    entity: { yaw: 0.3 },
    look: vi.fn(() => Promise.resolve()),
    pathfinder,
    registry: minecraftData('1.21.4'),
  })
  const controller = new AbortController()
  const ctx = {
    // The test double exposes the pathfinder methods used by movement.
    bot: bot as unknown as Bot,
    clock: systemClock,
    record: vi.fn(),
    onPathError: vi.fn(),
    signal: controller.signal,
  } satisfies BodyContext & { signal: AbortSignal }
  return {
    bot,
    ctx,
    controller,
    pathfinder,
    failWalk: () => {
      rejectWalk(new Error('Goal was changed'))
    },
  }
}

describe('prototype movement', () => {
  it('keeps its gaze down only while it owns a path in the End', async () => {
    const { bot, ctx, pathfinder, failWalk } = makeMovementContext('the_end')
    const walking = goNear(ctx, position(5, 65, 0))
    try {
      bot.emit('physicsTick')
      expect(bot.look).toHaveBeenLastCalledWith(0.3, -Math.PI / 2, true)
      bot.look.mockClear()

      holdNear(ctx, position(10, 65, 0), 2)
      bot.emit('physicsTick')
      expect(bot.look).not.toHaveBeenCalled()
      const laterGoal = pathfinder.goal
      failWalk()

      await expect(walking).resolves.toBe(false)
      expect(pathfinder.goal).toBe(laterGoal)
      expect(bot.listenerCount('physicsTick')).toBe(0)
    } finally {
      failWalk()
      await walking
    }
  })

  it('clears a pending pathfinder goal on abort and leaves a later goal in place', async () => {
    const { ctx, controller, pathfinder, failWalk } = makeMovementContext()
    const walking = goNear(ctx, position(5, 65, 0))

    try {
      controller.abort()
      expect(pathfinder.setGoal).toHaveBeenLastCalledWith(null)
      holdNear({ ...ctx, signal: new AbortController().signal }, position(10, 65, 0), 2)
      const laterGoal = pathfinder.goal
      failWalk()

      await expect(walking).resolves.toBe(false)
      expect(laterGoal).not.toBeNull()
      expect(pathfinder.goal).toBe(laterGoal)
    } finally {
      failWalk()
      await walking
    }
  })

  it('leaves a replacement goal in place when the old pathfinder promise rejects', async () => {
    const { ctx, pathfinder, failWalk } = makeMovementContext()
    const walking = goNear(ctx, position(5, 65, 0))
    holdNear(ctx, position(10, 65, 0), 2)
    const laterGoal = pathfinder.goal
    failWalk()

    await expect(walking).resolves.toBe(false)
    expect(pathfinder.goal).toBe(laterGoal)
    expect(ctx.onPathError).toHaveBeenCalledWith('Goal was changed')
  })
})
