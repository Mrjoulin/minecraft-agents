// Run-scoped event log: every event goes to a JSONL file and to live subscribers (dashboard).
import fs from 'node:fs'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import type { EventData, EventKind, RunEvent } from '../contracts/index.js'
import type { Clock } from '../runtime/index.js'

const MAX_SUBSCRIBERS = 50

export interface RunLog {
  readonly runId: string
  readonly logFile: string
  readonly startedAt: number
  readonly record: (kind: EventKind, data?: EventData) => RunEvent
  readonly subscribe: (listener: (event: RunEvent) => void) => () => void
  /** Resolves once every event recorded so far is on disk, in record order. */
  readonly close: () => Promise<void>
}

export interface RunLogOptions {
  readonly logDir: string
  readonly clock: Clock
  /** File name inside `logDir`; defaults to `run-<time>.jsonl`. Scenario runs use `events.jsonl`. */
  readonly fileName?: string
  /** Called when the log file cannot be written; the event still reaches subscribers. */
  readonly onWriteError?: (err: unknown) => void
}

const reportWriteError = (err: unknown) => {
  process.stderr.write(`[telemetry] failed to write log: ${String(err)}\n`)
}

export function createRunLog({
  logDir,
  clock,
  fileName,
  onWriteError = reportWriteError,
}: RunLogOptions): RunLog {
  fs.mkdirSync(logDir, { recursive: true })
  const startedAt = clock.now()
  const runId = new Date(startedAt).toISOString().replace(/[:.]/g, '-')
  const logFile = path.join(logDir, fileName ?? `run-${runId}.jsonl`)
  const emitter = new EventEmitter()
  emitter.setMaxListeners(MAX_SUBSCRIBERS)

  // Events are appended asynchronously on one promise chain, so lines always land in record order
  // while record() itself never blocks the event loop with file I/O (a synchronous append per pose
  // event used to add up to 80 blocking writes a second to the same loop that runs bot physics).
  // A failed write is reported through onWriteError and the chain continues with the next event.
  let tail: Promise<void> = Promise.resolve()

  function record(kind: EventKind, data: EventData = {}): RunEvent {
    const event: RunEvent = Object.freeze({ ...data, t: clock.now() - startedAt, kind })
    tail = tail
      .then(() => fs.promises.appendFile(logFile, JSON.stringify(event) + '\n'))
      .catch((err: unknown) => {
        onWriteError(err)
      })
    emitter.emit('event', event)
    return event
  }

  function subscribe(listener: (event: RunEvent) => void) {
    emitter.on('event', listener)
    return () => {
      emitter.off('event', listener)
    }
  }

  // A barrier, not a shutdown: later record() calls keep appending; close() only waits out the
  // events recorded before it, so a caller that reads the file (the runner after a run, tests)
  // sees every event. Unfollowed writes would still flush before process exit, since pending
  // fs promises keep the event loop alive.
  async function close(): Promise<void> {
    await tail
  }

  return Object.freeze({ runId, logFile, startedAt, record, subscribe, close })
}
