// Loads run folders for a report: a batch folder (`batch.json` names its runs), a single run folder, or a
// folder of run folders. Missing or partial runs are counted as problems, never thrown on.
import fs from 'node:fs/promises'
import path from 'node:path'
import { RUN_FILES, RunResultSchema, type RunEvent } from '../../src/contracts/index.js'
import { parseEvents } from '../../src/telemetry/index.js'
import { BATCH_FILE, BatchFileSchema } from '../runner/index.js'
import type { LoadedRun, LoadedRuns, LoadProblem } from './types.js'

const exists = async (file: string): Promise<boolean> =>
  fs.access(file).then(
    () => true,
    () => false,
  )

async function readText(file: string): Promise<string | null> {
  return fs.readFile(file, 'utf8').then(
    (text) => text,
    () => null,
  )
}

/** Valid events of a log plus how many lines were skipped (truncated last line of a live run, garbage). */
function parseEventsTolerant(text: string): { events: readonly RunEvent[]; bad: number } {
  const events: RunEvent[] = []
  let bad = 0
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      events.push(...parseEvents(line))
    } catch {
      bad += 1
    }
  }
  return { events, bad }
}

/** Reads one run folder; null when it holds neither result.json nor events.jsonl. */
async function loadRun(dir: string): Promise<{ run: LoadedRun | null; problems: LoadProblem[] }> {
  const problems: LoadProblem[] = []
  const resultText = await readText(path.join(dir, RUN_FILES.result))
  const eventsText = await readText(path.join(dir, RUN_FILES.events))
  if (resultText === null && eventsText === null) return { run: null, problems }
  let result = null
  if (resultText !== null) {
    const parsed = RunResultSchema.safeParse(safeJson(resultText))
    if (parsed.success) result = parsed.data
    else problems.push({ path: dir, reason: 'result.json is not a valid run result' })
  } else problems.push({ path: dir, reason: 'no result.json (run unfinished or crashed)' })
  const { events, bad } = parseEventsTolerant(eventsText ?? '')
  if (eventsText === null) problems.push({ path: dir, reason: 'no events.jsonl' })
  if (bad > 0) problems.push({ path: dir, reason: `${bad} unreadable event line(s) skipped` })
  const runId = result?.runId ?? path.basename(dir)
  return { run: { runId, dir, result, events, badEventLines: bad }, problems }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function loadBatch(batchDir: string): Promise<LoadedRuns> {
  const text = (await readText(path.join(batchDir, BATCH_FILE))) ?? ''
  const batch = BatchFileSchema.safeParse(safeJson(text))
  if (!batch.success) return { runs: [], problems: [{ path: batchDir, reason: 'batch.json is not valid' }] }
  const runsDir = path.dirname(path.resolve(batchDir))
  const runs: LoadedRun[] = []
  const problems: LoadProblem[] = []
  for (const job of batch.data.jobs) {
    if (job.runId === null) {
      problems.push({ path: `${batchDir}#${job.id}`, reason: `job ${job.status}: no run folder` })
      continue
    }
    const dir = path.join(runsDir, job.runId)
    const loaded = await loadRun(dir)
    if (loaded.run === null) problems.push({ path: dir, reason: 'run folder missing or empty' })
    else runs.push(loaded.run)
    problems.push(...loaded.problems)
  }
  return { runs, problems }
}

async function loadAny(input: string): Promise<LoadedRuns> {
  if (await exists(path.join(input, BATCH_FILE))) return loadBatch(input)
  const single = await loadRun(input)
  if (single.run !== null) return { runs: [single.run], problems: single.problems }
  const entries = await fs.readdir(input, { withFileTypes: true }).catch(() => null)
  if (entries === null) return { runs: [], problems: [{ path: input, reason: 'not a folder' }] }
  const children = entries.filter((e) => e.isDirectory() && !e.name.startsWith('batch-'))
  const loaded = await Promise.all(children.map((e) => loadRun(path.join(input, e.name))))
  const runs = loaded.flatMap((l) => (l.run === null ? [] : [l.run]))
  const problems = loaded.flatMap((l) => l.problems)
  if (runs.length === 0) problems.push({ path: input, reason: 'no run folders found' })
  return { runs, problems }
}

/** Loads every input (batch folder, run folder or folder of runs); a run named twice is loaded once. */
export async function loadRuns(inputs: readonly string[]): Promise<LoadedRuns> {
  const parts = await Promise.all(inputs.map(loadAny))
  const seen = new Set<string>()
  const runs = parts
    .flatMap((p) => p.runs)
    .filter((run) => {
      const key = path.resolve(run.dir)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  return { runs, problems: parts.flatMap((p) => p.problems) }
}
