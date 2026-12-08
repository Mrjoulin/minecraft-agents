// One screening session: choose the seeds, screen them, append every result to a JSONL file under
// `worlds/.screen/` and, for candidate seeds, store the results back into `sim/worlds/candidates.json`.
import fs from 'node:fs/promises'
import path from 'node:path'
import { loadCandidates, saveCandidates, seedsToScreen, withScreenings } from './candidates.js'
import { SCREEN_FOLDER, screenSeeds, type ScreenOptions, type ScreenResult } from './screen.js'

export interface ScreenRunOptions extends Omit<ScreenOptions, 'seeds' | 'onResult'> {
  readonly worldsDir: string
  /** Seeds named on the command line, screened in addition to the candidates chosen below. */
  readonly seeds: readonly string[]
  readonly fromCandidates: boolean
  readonly rescreen: boolean
  readonly onResult?: (result: ScreenResult) => void
}

export interface ScreenRunSummary {
  readonly results: readonly ScreenResult[]
  readonly resultsFile: string
}

function stampOf(now: Date): string {
  return now.toISOString().replace(/[:.]/g, '-')
}

/** Screens the chosen seeds; results reach `onResult` and the JSONL file as soon as each seed is done. */
export async function runScreening(options: ScreenRunOptions): Promise<ScreenRunSummary> {
  const candidates = options.fromCandidates ? await loadCandidates(options.worldsDir) : null
  const chosen = candidates ? seedsToScreen(candidates, options.rescreen) : []
  const seeds = [...new Set([...options.seeds, ...chosen])]
  const dir = path.join(options.root, SCREEN_FOLDER)
  await fs.mkdir(dir, { recursive: true })
  const resultsFile = path.join(dir, `results-${stampOf(new Date())}.jsonl`)
  let writes: Promise<void> = Promise.resolve()
  const results = await screenSeeds({
    ...options,
    seeds,
    onResult: (result) => {
      writes = writes.then(() => fs.appendFile(resultsFile, `${JSON.stringify(result)}\n`))
      options.onResult?.(result)
    },
  })
  await writes
  if (candidates) {
    await saveCandidates(options.worldsDir, withScreenings(candidates, results, new Date().toISOString()))
  }
  return { results, resultsFile }
}
