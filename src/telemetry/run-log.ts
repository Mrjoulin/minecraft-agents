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

  function record(kind: EventKind, data: EventData = {}): RunEvent {
    const event: RunEvent = Object.freeze({ ...data, t: clock.now() - startedAt, kind })
    try {
      fs.appendFileSync(logFile, JSON.stringify(event) + '\n')
    } catch (err) {
      onWriteError(err)
    }
    emitter.emit('event', event)
    return event
  }

  function subscribe(listener: (event: RunEvent) => void) {
    emitter.on('event', listener)
    return () => {
      emitter.off('event', listener)
    }
  }

  return Object.freeze({ runId, logFile, startedAt, record, subscribe })
}
