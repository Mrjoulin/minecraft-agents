// One scan of the runs folder: which runs exist, what is new in each, and the sorted summaries.
import fs from 'node:fs/promises'
import path from 'node:path'
import { errorMessage, withTimeout, type Clock } from '../../src/runtime/index.js'
import { buildSummary } from './build-summary.js'
import { NEW_TRACK, problemOf, readTrack, type Track } from './run-track.js'
import { isRunId } from './run-id.js'
import type { RunSummary } from './summary-types.js'
import { isMissing } from './tail.js'

/** Batch folders of the orchestrator (P6) sit beside the runs and hold only batch.json. */
const BATCH_FOLDER_PREFIX = 'batch-'

const IO_TIMEOUT_MS = 5000

export interface PollerOptions {
  readonly runsDir: string
  readonly clock: Clock
  /** Called for failures that were handled (an unreadable run folder); polling goes on. */
  readonly onError?: (err: unknown, context: string) => void
}

export interface Poller {
  /** Reads what changed since the last scan and returns every run's summary. Never throws. */
  poll(): Promise<readonly RunSummary[]>
}

const byNewest = (a: RunSummary, b: RunSummary): number =>
  (b.startedAtMs ?? 0) - (a.startedAtMs ?? 0) || a.id.localeCompare(b.id)

/**
 * Running runs first, in a fixed order (by id) because their start time is only an estimate and rows
 * must not jump around on a live page; then finished runs, newest first.
 */
function sortSummaries(summaries: readonly RunSummary[]): readonly RunSummary[] {
  const running = summaries.filter((s) => s.status === 'running').sort((a, b) => a.id.localeCompare(b.id))
  const finished = summaries.filter((s) => s.status !== 'running').sort(byNewest)
  return [...running, ...finished]
}

export function createPoller({ runsDir, clock, onError }: PollerOptions): Poller {
  let tracks: ReadonlyMap<string, Track> = new Map()
  const report = (err: unknown, context: string) => {
    onError?.(err, context)
  }

  async function listRunIds(): Promise<readonly string[]> {
    try {
      const read = fs.readdir(runsDir, { withFileTypes: true })
      const entries = await withTimeout(read, IO_TIMEOUT_MS, 'list runs')
      return entries
        .filter((e) => e.isDirectory() && isRunId(e.name) && !e.name.startsWith(BATCH_FOLDER_PREFIX))
        .map((e) => e.name)
    } catch (err) {
      if (!isMissing(err)) report(err, 'listing the runs folder')
      return []
    }
  }

  async function pollRun(id: string, previous: Track): Promise<Track> {
    if (previous.settled) return previous
    try {
      const read = readTrack(path.join(runsDir, id), previous)
      return await withTimeout(read, IO_TIMEOUT_MS, `read run ${id}`)
    } catch (err) {
      report(err, `reading run ${id}`)
      return { ...previous, resultProblem: `cannot read the run folder: ${errorMessage(err)}` }
    }
  }

  return Object.freeze({
    async poll() {
      const next = new Map<string, Track>()
      for (const id of await listRunIds()) next.set(id, await pollRun(id, tracks.get(id) ?? NEW_TRACK))
      tracks = next
      const now = clock.now()
      const all = [...next].map(([id, t]) =>
        buildSummary({
          id,
          fold: t.fold,
          result: t.result,
          startedAtMs: t.startedAtMs,
          lastEventAtMs: t.lastEventAtMs,
          now,
          problem: problemOf(t),
        }),
      )
      return sortSummaries(all)
    },
  })
}
