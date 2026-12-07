// A deterministic clock for runtime tests: `sleep` waits for `run()` to move time forward.
import type { Clock } from '../../../runtime/index.js'

interface Timer {
  readonly at: number
  readonly fire: () => void
}

const settle = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve)
  })

export interface TestClock extends Clock {
  /** Fires timers in time order until `done` settles (or nothing is pending), then returns its value. */
  run<T>(done: Promise<T>, maxTimers?: number): Promise<T>
}

export function createTestClock(): TestClock {
  let now = 0
  let timers: Timer[] = []
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      timers = [...timers, { at: now + Math.max(0, ms), fire: resolve }]
    })
  async function run<T>(done: Promise<T>, maxTimers = 100_000): Promise<T> {
    const status: { finished: boolean } = { finished: false }
    const isFinished = () => status.finished
    const result = done.finally(() => {
      status.finished = true
    })
    for (let fired = 0; !isFinished() && fired < maxTimers; fired++) {
      await settle()
      if (isFinished()) break
      const next = [...timers].sort((a, b) => a.at - b.at)[0]
      if (!next) break
      timers = timers.filter((t) => t !== next)
      now = Math.max(now, next.at)
      next.fire()
    }
    return result
  }
  return { now: () => now, sleep, run }
}
