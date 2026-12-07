import type { Bot } from 'mineflayer'
import { describe, expect, it, vi } from 'vitest'
import { position, systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { goNear, holdNear } from './movement.js'

function makeMovementContext() {
  let goal: unknown
  let rejectWalk: (reason: Error) => void = () => undefined
  const pathfinder = {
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
  const controller = new AbortController()
  const ctx = {
    // The test double exposes the pathfinder methods used by movement.
    bot: { username: 'Tester', game: { dimension: 'overworld' }, pathfinder } as unknown as Bot,
    clock: systemClock,
    record: vi.fn(),
    onPathError: vi.fn(),
    signal: controller.signal,
  } satisfies BodyContext & { signal: AbortSignal }
  return {
    ctx,
    controller,
    pathfinder,
    failWalk: () => {
      rejectWalk(new Error('Goal was changed'))
    },
  }
}

describe('prototype movement', () => {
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
