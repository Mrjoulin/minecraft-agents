// What is known about one run folder between polls, and how to bring it up to date by reading only what is new.
import fs from 'node:fs/promises'
import path from 'node:path'
import { RUN_FILES, RunResultSchema, type RunResult } from '../../src/contracts/index.js'
import { EMPTY_FOLD, foldEvents } from './run-fold.js'
import type { RunFold } from './summary-types.js'
import { isMissing, parseEventLine, readAppended } from './tail.js'

export interface Track {
  readonly fold: RunFold
  readonly offset: number
  readonly badLines: number
  readonly result: RunResult | null
  readonly resultProblem: string | null
  readonly startedAtMs: number | null
  readonly lastEventAtMs: number | null
  /** The result is in and the log has stopped growing: nothing more to read. */
  readonly settled: boolean
}

export const NEW_TRACK: Track = Object.freeze({
  fold: EMPTY_FOLD,
  offset: 0,
  badLines: 0,
  result: null,
  resultProblem: null,
  startedAtMs: null,
  lastEventAtMs: null,
  settled: false,
})

async function readResult(file: string): Promise<{ result: RunResult | null; problem: string | null }> {
  let text: string
  try {
    text = await fs.readFile(file, 'utf8')
  } catch (err) {
    if (isMissing(err)) return { result: null, problem: null }
    throw err
  }
  try {
    const parsed = RunResultSchema.safeParse(JSON.parse(text))
    if (parsed.success) return { result: parsed.data, problem: null }
    return {
      result: null,
      problem: `result.json is not valid: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
    }
  } catch {
    // Most likely the runner is writing the file right now; it is read again on the next poll.
    return { result: null, problem: 'result.json is not valid JSON (yet)' }
  }
}

/** Reads what is new in one run folder: appended events and, until it is final, result.json. */
export async function readTrack(dir: string, previous: Track): Promise<Track> {
  const read = await readAppended(path.join(dir, RUN_FILES.events), previous.offset)
  const base = read?.truncated ? NEW_TRACK : previous
  const events = (read?.lines ?? []).map(parseEventLine)
  const valid = events.filter((e) => e !== null)
  const fold = foldEvents(base.fold, valid)
  const lastEventAtMs = read?.mtimeMs ?? base.lastEventAtMs
  const loaded = base.result
    ? { result: base.result, problem: null }
    : await readResult(path.join(dir, RUN_FILES.result))
  return {
    fold,
    offset: base.offset + (read?.consumed ?? 0),
    badLines: base.badLines + (events.length - valid.length),
    result: loaded.result,
    resultProblem: loaded.problem,
    // The wall clock start of a live run is when its latest event was written minus its run time.
    startedAtMs: lastEventAtMs === null || fold.eventCount === 0 ? null : lastEventAtMs - fold.lastT,
    lastEventAtMs,
    settled: loaded.result !== null && (read?.lines.length ?? 0) === 0 && (read?.consumed ?? 0) === 0,
  }
}

/** What is wrong with the run's files, if anything, in a few words. */
export function problemOf(track: Track): string | null {
  if (track.resultProblem !== null) return track.resultProblem
  return track.badLines > 0 ? `${track.badLines} unreadable line(s) in events.jsonl` : null
}
