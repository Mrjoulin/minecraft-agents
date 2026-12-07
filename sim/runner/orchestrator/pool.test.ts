import { describe, expect, it } from 'vitest'
import { runPool } from './pool.js'

const idle = () => new Promise<void>((resolve) => setTimeout(resolve, 2))

describe('runPool', () => {
  it('processes every item with at most `limit` in flight', async () => {
    let active = 0
    let peak = 0
    const done: number[] = []
    const skipped = await runPool(
      [1, 2, 3, 4, 5, 6, 7],
      3,
      async (n) => {
        active += 1
        peak = Math.max(peak, active)
        await idle()
        active -= 1
        done.push(n)
      },
      new AbortController().signal,
    )
    expect(peak).toBe(3)
    expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(skipped).toEqual([])
  })
  it('starts nothing new after an abort and returns what never started', async () => {
    const abort = new AbortController()
    const seen: number[] = []
    const skipped = await runPool(
      [1, 2, 3, 4],
      1,
      async (n) => {
        seen.push(n)
        if (n === 2) abort.abort()
        await idle()
      },
      abort.signal,
    )
    expect(seen).toEqual([1, 2])
    expect(skipped).toEqual([3, 4])
  })
  it('lets the other lanes finish before it rethrows a worker error', async () => {
    const done: number[] = []
    const run = runPool(
      [1, 2, 3],
      3,
      async (n) => {
        await idle()
        if (n === 1) throw new Error('boom')
        done.push(n)
      },
      new AbortController().signal,
    )
    await expect(run).rejects.toThrow('boom')
    expect(done.sort()).toEqual([2, 3])
  })
  it('copes with no items', async () => {
    expect(await runPool([], 4, () => Promise.resolve(), new AbortController().signal)).toEqual([])
  })
})
