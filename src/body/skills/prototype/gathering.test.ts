import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { describe, expect, it, vi } from 'vitest'
import type { EventData } from '../../../contracts/index.js'
import { systemClock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { collectLogs, collectShortfall } from './gathering.js'

function makeGatheringContext() {
  const blockPosition = new Vec3(0, 65, 1)
  let logs = 0
  let finishedCollecting: () => void = () => undefined
  let finishedCancelling: () => void = () => undefined
  const collectBlock = {
    collect: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishedCollecting = () => {
            finishedCollecting = () => undefined
            logs += 1
            resolve()
          }
        }),
    ),
    cancelTask: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishedCancelling = () => {
            resolve()
          }
        }),
    ),
  }
  const pathfinder = { setGoal: vi.fn() }
  const controller = new AbortController()
  const ctx = {
    // The test double exposes the small subset of Mineflayer that collecting logs uses.
    bot: {
      username: 'Tester',
      blockAt: () => ({ position: blockPosition }),
      collectBlock,
      entity: { position: new Vec3(0, 65, 0) },
      findBlocks: () => [blockPosition],
      inventory: { items: () => [{ name: 'oak_log', count: logs }] },
      pathfinder,
      stopDigging: vi.fn(),
    } as unknown as Bot,
    clock: systemClock,
    record: vi.fn(),
    onPathError: vi.fn(),
    signal: controller.signal,
    reportProgress: vi.fn<(data: EventData) => void>(),
  } satisfies BodyContext & { signal: AbortSignal; reportProgress: (data: EventData) => void }
  return {
    ctx,
    controller,
    collectBlock,
    pathfinder,
    finishCollecting: () => {
      finishedCollecting()
    },
    finishCancelling: () => {
      finishedCancelling()
    },
  }
}

describe('prototype log gathering', () => {
  it('cancels the plugin and clears its path before a later goal can be set', async () => {
    const kit = makeGatheringContext()
    const collecting = collectLogs(kit.ctx, 1)

    try {
      kit.controller.abort()
      expect(kit.collectBlock.cancelTask).toHaveBeenCalledTimes(1)
      expect(kit.pathfinder.setGoal).toHaveBeenLastCalledWith(null)
      kit.pathfinder.setGoal('later goal')
      kit.finishCollecting()
      kit.finishCancelling()

      await expect(collecting).resolves.toBe(1)
      expect(kit.pathfinder.setGoal).toHaveBeenLastCalledWith('later goal')
      expect(kit.ctx.reportProgress).toHaveBeenCalledWith({ collected: 1, requested: 1 })
    } finally {
      kit.finishCollecting()
      kit.finishCancelling()
      await collecting
    }
  })
})

describe('collectLogs with an unreachable tree', () => {
  it('goes for the next log instead of retrying one that had no path', async () => {
    const near = new Vec3(0, 65, 1)
    const far = new Vec3(0, 65, 9)
    let logs = 0
    const tried: Vec3[] = []
    const collect = vi.fn((block: { position: Vec3 }) => {
      tried.push(block.position)
      if (block.position.equals(near)) return Promise.reject(new Error('No path to the goal!'))
      logs += 1
      return Promise.resolve()
    })
    const ctx = {
      bot: {
        username: 'Tester',
        blockAt: (p: Vec3) => ({ position: p }),
        collectBlock: { collect, cancelTask: () => Promise.resolve() },
        entity: { position: new Vec3(0, 65, 0) },
        // Nearest first, as Mineflayer returns them.
        findBlocks: () => [near, far],
        inventory: { items: () => [{ name: 'oak_log', count: logs }] },
        pathfinder: { setGoal: vi.fn() },
        stopDigging: vi.fn(),
      } as unknown as Bot,
      clock: systemClock,
      record: vi.fn(),
      onPathError: vi.fn(),
    } satisfies BodyContext

    await expect(collectLogs(ctx, 2)).resolves.toBe(2)
    expect(tried.filter((p) => p.equals(near))).toHaveLength(1)
  })
})

describe('collectShortfall', () => {
  it('is a failure when a caller without a stop callback gets fewer logs than asked', () => {
    expect(collectShortfall(0, 4, false)).toBe('found no reachable logs (asked for 4)')
    expect(collectShortfall(2, 4, false)).toBe('collected 2 of 4 logs; no more reachable logs')
  })
  it('is no failure when enough logs came in or the caller stopped the run on purpose', () => {
    expect(collectShortfall(4, 4, false)).toBeNull()
    expect(collectShortfall(5, 4, false)).toBeNull()
    expect(collectShortfall(1, 4, true)).toBeNull()
  })
})
