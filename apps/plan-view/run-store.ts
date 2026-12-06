// What the Plan view has read of each run: the plan-relevant events, kept in memory and brought up to date by
// reading only what was appended. One read at a time per run, so two requests never read the same bytes twice.
import path from 'node:path'
import { RUN_FILES, type RunEvent } from '../../src/contracts/index.js'
import { errorMessage } from '../../src/runtime/index.js'
import { PLAN_EVENT_KINDS } from './parse-events.js'
import { parseEventLine, readAppended } from './log-tail.js'
import { isRunId } from './run-id.js'

/** Run states kept in memory; the least recently opened are forgotten (they are re-read on demand). */
const MAX_CACHED_RUNS = 16
/** Chunks read per refresh, so one request never reads an unbounded log. */
const MAX_CHUNKS_PER_REFRESH = 64

export interface RunState {
  /** Plan-relevant events only (plans, milestones, beliefs, run start and end), in log order. */
  readonly events: readonly RunEvent[]
  readonly offset: number
  /** Log lines that were not events. */
  readonly badLines: number
  /** Run time of the newest event of any kind. */
  readonly lastT: number
  readonly problem: string | null
}

const EMPTY_STATE: RunState = Object.freeze({
  events: [],
  offset: 0,
  badLines: 0,
  lastT: 0,
  problem: null,
})

export interface RunStore {
  /** The run's state brought up to date. Never rejects: a read failure is reported in `problem`. */
  load(runDir: string, runId: string): Promise<RunState>
}

function absorb(state: RunState, lines: readonly string[], consumed: number): RunState {
  const parsed = lines.map(parseEventLine)
  const events = parsed.filter((e): e is RunEvent => e !== null)
  return {
    events: [...state.events, ...events.filter((e) => PLAN_EVENT_KINDS.has(e.kind))],
    offset: state.offset + consumed,
    badLines: state.badLines + (parsed.length - events.length),
    lastT: events.reduce((latest, e) => Math.max(latest, e.t), state.lastT),
    problem: null,
  }
}

async function refresh(file: string, previous: RunState): Promise<RunState> {
  let state = previous
  for (let i = 0; i < MAX_CHUNKS_PER_REFRESH; i++) {
    const read = await readAppended(file, state.offset)
    if (read === null) return state
    const base = read.truncated ? EMPTY_STATE : state
    state = absorb(base, read.lines, read.consumed)
    if (read.consumed === 0 || state.offset >= read.size) break
  }
  return state
}

export function createRunStore(onError?: (err: unknown, context: string) => void): RunStore {
  let states: ReadonlyMap<string, Promise<RunState>> = new Map()

  async function advance(previous: Promise<RunState>, dir: string, runId: string): Promise<RunState> {
    const before = await previous
    try {
      return await refresh(path.join(dir, RUN_FILES.events), before)
    } catch (err) {
      onError?.(err, `reading the log of run ${runId}`)
      return { ...before, problem: `cannot read the log: ${errorMessage(err)}` }
    }
  }

  return Object.freeze({
    load(runDir: string, runId: string): Promise<RunState> {
      // A run id is a folder name; the caller has checked it, and this keeps the cache keys honest too.
      if (!isRunId(runId)) return Promise.resolve({ ...EMPTY_STATE, problem: 'invalid run id' })
      const next = advance(states.get(runId) ?? Promise.resolve(EMPTY_STATE), runDir, runId)
      const kept = [...states].filter(([id]) => id !== runId).slice(-(MAX_CACHED_RUNS - 1))
      states = new Map([...kept, [runId, next]])
      return next
    },
  })
}
