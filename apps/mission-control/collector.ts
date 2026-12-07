// Watches `<runsDir>/*/`, tails each run's events.jsonl and reads result.json when it appears, and tells
// subscribers when anything a viewer can see has changed. It only reads files, so a crashed run, a
// half-written line or a broken result file never stops the others.
import type { Clock } from '../../src/runtime/index.js'
import { createPoller } from './poller.js'
import type { RunSummary } from './summary-types.js'

export const DEFAULT_POLL_MS = 1000

export interface CollectorOptions {
  readonly runsDir: string
  readonly clock: Clock
  readonly pollMs?: number
  /** Called for failures that were handled (an unreadable run folder); the collector keeps going. */
  readonly onError?: (err: unknown, context: string) => void
}

type SummaryListener = (summaries: readonly RunSummary[]) => void

export interface Collector {
  /** Scans the runs folder once. Resolves true when something a viewer can see has changed. */
  pollOnce(): Promise<boolean>
  summaries(): readonly RunSummary[]
  get(runId: string): RunSummary | undefined
  /** The listener gets the full list after every change. Returns the unsubscribe function. */
  subscribe(listener: SummaryListener): () => void
  /** Starts polling every `pollMs` until `close()`. */
  start(): void
  close(): Promise<void>
}

/** What a viewer sees change: everything except the elapsed time, which pages count up themselves. */
const fingerprint = (summaries: readonly RunSummary[]): string =>
  JSON.stringify(summaries, (key, value: unknown) => (key === 'elapsedMs' ? undefined : value))

/** A promise that resolves when `trigger()` is called, so a sleeping loop can wake up and end. */
function createStopSignal(): { readonly stopped: Promise<void>; trigger(): void } {
  let trigger = (): void => undefined
  const stopped = new Promise<void>((resolve) => {
    trigger = resolve
  })
  return {
    stopped,
    trigger: () => {
      trigger()
    },
  }
}

export function createCollector(options: CollectorOptions): Collector {
  const { clock, pollMs = DEFAULT_POLL_MS } = options
  const poller = createPoller(options)
  let current: readonly RunSummary[] = []
  let shown = fingerprint(current)
  let listeners: readonly SummaryListener[] = []
  let closed = false
  let looping: Promise<void> = Promise.resolve()
  const stop = createStopSignal()

  async function pollOnce(): Promise<boolean> {
    current = await poller.poll()
    const print = fingerprint(current)
    if (print === shown) return false
    shown = print
    for (const listener of listeners) listener(current)
    return true
  }

  async function loop(): Promise<void> {
    while (!closed) {
      try {
        await pollOnce()
      } catch (err) {
        // A failing subscriber must not end the watching; the error goes to the owner and polling goes on.
        options.onError?.(err, 'publishing run updates')
      }
      await Promise.race([clock.sleep(pollMs), stop.stopped])
    }
  }

  return Object.freeze({
    pollOnce,
    summaries: () => current,
    get: (runId: string) => current.find((s) => s.id === runId),
    subscribe(listener: SummaryListener) {
      listeners = [...listeners, listener]
      return () => {
        listeners = listeners.filter((l) => l !== listener)
      }
    },
    start() {
      if (!closed) looping = loop()
    },
    async close() {
      closed = true
      stop.trigger()
      await looping
    },
  })
}
