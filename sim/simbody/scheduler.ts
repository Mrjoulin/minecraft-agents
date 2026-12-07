// Discrete-event scheduler: simulated time only moves when every pending skill is waiting, and then
// jumps straight to the earliest completion. Nothing waits in real time.
import type { Clock } from '../../src/runtime/index.js'

const DEFAULT_MAX_EVENTS = 5_000_000

export type SleepResult = 'elapsed' | 'aborted'

interface Timer {
  readonly at: number
  readonly seq: number
  readonly fire: () => void
}

interface RunOptions {
  /** Safety valve against a policy that loops forever; exceeding it is a programmer error. */
  readonly maxEvents?: number
}

export interface Scheduler {
  /** Simulated time in ms. */
  now(): number
  /** Resolves `'elapsed'` when simulated time reaches now + ms, or `'aborted'` as soon as the signal fires. */
  sleep(ms: number, signal?: AbortSignal): Promise<SleepResult>
  /** Fires timers in time order until none is pending. */
  runUntilIdle(options?: RunOptions): Promise<void>
  /** Fires every timer due within `ms` and leaves the clock exactly `ms` later. */
  advanceBy(ms: number): Promise<void>
  /** Number of sleeping skills. */
  pending(): number
}

/** Lets every continuation that is ready run before time moves on. */
function settle(): Promise<void> {
  return new Promise<void>((resolve) => {
    setImmediate(resolve)
  })
}

function isEarlier(a: Timer, b: Timer): boolean {
  return a.at < b.at || (a.at === b.at && a.seq < b.seq)
}

function earliest(timers: readonly Timer[]): Timer | undefined {
  return timers.reduce<Timer | undefined>(
    (best, t) => (best === undefined || isEarlier(t, best) ? t : best),
    undefined,
  )
}

/** Creates a scheduler whose clock starts at `startMs`. */
export function createScheduler(startMs = 0): Scheduler {
  let nowMs = startMs
  let nextSeq = 0
  let timers: readonly Timer[] = []

  function sleep(ms: number, signal?: AbortSignal): Promise<SleepResult> {
    if (signal?.aborted) return Promise.resolve('aborted')
    return new Promise<SleepResult>((resolve) => {
      const onAbort = () => {
        timers = timers.filter((t) => t !== timer)
        resolve('aborted')
      }
      const timer: Timer = {
        at: nowMs + Math.max(0, ms),
        seq: nextSeq++,
        fire: () => {
          signal?.removeEventListener('abort', onAbort)
          resolve('elapsed')
        },
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      timers = [...timers, timer]
    })
  }

  async function fireNext(limitMs: number): Promise<boolean> {
    const timer = earliest(timers)
    if (timer === undefined || timer.at > limitMs) return false
    timers = timers.filter((t) => t !== timer)
    nowMs = Math.max(nowMs, timer.at)
    timer.fire()
    await settle()
    return true
  }

  async function runUntilIdle({ maxEvents = DEFAULT_MAX_EVENTS }: RunOptions = {}): Promise<void> {
    await settle()
    for (let fired = 0; await fireNext(Infinity); fired++) {
      if (fired >= maxEvents) throw new Error(`scheduler: over ${maxEvents} events, the policy never stops`)
    }
  }

  async function advanceBy(ms: number): Promise<void> {
    const target = nowMs + Math.max(0, ms)
    await settle()
    while (await fireNext(target)) {
      // keep firing until nothing is due before the target
    }
    nowMs = target
  }

  return Object.freeze({ now: () => nowMs, sleep, runUntilIdle, advanceBy, pending: () => timers.length })
}

/** The scheduler's time as an injectable Clock, so run logs and agent code share simulated time. */
export function createSimClock(scheduler: Scheduler): Clock {
  return Object.freeze({
    now: () => scheduler.now(),
    sleep: async (ms: number) => {
      await scheduler.sleep(ms)
    },
  })
}
