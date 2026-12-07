// Pushes a new model to every page watching a run whenever the run's log has grown.
import { errorMessage } from '../../src/runtime/index.js'
import type { PlanStream } from './plan-stream.js'
import type { PlanModel } from './plan-types.js'

export interface Snapshot {
  readonly model: PlanModel
  /** Changes whenever anything a viewer can see changes. */
  readonly signature: string
}

export interface LiveUpdatesOptions {
  readonly stream: PlanStream
  /** The run's current model, or null when the run is gone. */
  readonly snapshot: (runId: string) => Promise<Snapshot | null>
  readonly pollMs: number
  readonly onError?: (err: unknown, context: string) => void
}

export interface LiveUpdates {
  /** Records what a page was just sent, so the next tick only pushes real changes. */
  sent(runId: string, signature: string): void
  close(): void
}

export function createLiveUpdates({ stream, snapshot, pollMs, onError }: LiveUpdatesOptions): LiveUpdates {
  let last: ReadonlyMap<string, string> = new Map()
  let ticking = false

  const sent = (runId: string, signature: string): void => {
    last = new Map([...last, [runId, signature]])
  }

  async function tick(): Promise<void> {
    // A slow read must not pile up ticks behind it.
    if (ticking) return
    ticking = true
    try {
      for (const runId of stream.watched()) {
        const snap = await snapshot(runId)
        if (snap === null || last.get(runId) === snap.signature) continue
        sent(runId, snap.signature)
        stream.send(runId, snap.model)
      }
    } catch (err) {
      onError?.(err, `publishing plan updates: ${errorMessage(err)}`)
    } finally {
      ticking = false
    }
  }

  const timer = setInterval(() => {
    void tick()
  }, pollMs)
  timer.unref()

  return Object.freeze({
    sent,
    close() {
      clearInterval(timer)
    },
  })
}
