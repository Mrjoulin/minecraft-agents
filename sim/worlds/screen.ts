// Screens seeds: a throwaway server per seed generates the world, a survey measures where spawn and the
// structures lie, and `judgeSeed` says whether the world is good for test runs. Nothing is published: the
// server folder is deleted and the results go to one JSONL file under `worlds/.screen/`.
import fs from 'node:fs/promises'
import path from 'node:path'
import { errorMessage } from '../../src/runtime/index.js'
import { judgeSeed, type ScreenLimits, type ScreenVerdict } from './screen-score.js'
import { startWorldServer } from './server.js'
import { surveyWorld } from './survey.js'

export const SCREEN_FOLDER = path.join('worlds', '.screen')

export interface ScreenResult {
  readonly seed: string
  readonly spawn: { readonly x: number; readonly z: number } | null
  readonly spawnDry: boolean | null
  /** Blocks from spawn to each structure found (Nether ones from the portal exit under spawn). */
  readonly stats: Readonly<Record<string, number>>
  readonly verdict: ScreenVerdict
  readonly seconds: number
  /** Set when the server or a probe failed; the verdict is then a failure too. */
  readonly error: string | null
}

export interface ScreenOptions {
  readonly root: string
  readonly jarPath: string
  readonly seeds: readonly string[]
  /** Lane `i` uses ports `gamePort + 2i` and `rconPort + 2i`. */
  readonly gamePort: number
  readonly rconPort: number
  readonly parallel: number
  readonly limits?: ScreenLimits
  /** Called with each finished result, in finishing order. */
  readonly onResult?: (result: ScreenResult) => void
}

function failedResult(seed: string, error: string, started: number): ScreenResult {
  return {
    seed,
    spawn: null,
    spawnDry: null,
    stats: {},
    verdict: { pass: false, failures: [error], score: null },
    seconds: secondsSince(started),
    error,
  }
}

function secondsSince(started: number): number {
  return Math.round((Date.now() - started) / 100) / 10
}

async function screenOne(options: ScreenOptions, seed: string, lane: number): Promise<ScreenResult> {
  const started = Date.now()
  const serverDir = path.join(options.root, SCREEN_FOLDER, `lane-${lane}`, 'server')
  await fs.rm(path.dirname(serverDir), { recursive: true, force: true })
  try {
    const server = await startWorldServer({
      serverDir,
      jarPath: options.jarPath,
      seed,
      gamePort: options.gamePort + lane * 2,
      rconPort: options.rconPort + lane * 2,
    })
    try {
      const survey = await surveyWorld(server.console)
      const verdict = judgeSeed({ spawnDry: survey.spawnDry, stats: survey.stats }, options.limits)
      return {
        seed,
        spawn: survey.spawn,
        spawnDry: survey.spawnDry,
        stats: survey.stats,
        verdict,
        seconds: secondsSince(started),
        error: null,
      }
    } finally {
      await server.stop()
    }
  } catch (err) {
    return failedResult(seed, errorMessage(err), started)
  } finally {
    await fs.rm(path.dirname(serverDir), { recursive: true, force: true })
  }
}

/** Screens every seed with `parallel` servers at once; results come back in the order of `seeds`. */
export async function screenSeeds(options: ScreenOptions): Promise<readonly ScreenResult[]> {
  const results: (ScreenResult | undefined)[] = options.seeds.map(() => undefined)
  let next = 0
  const lane = async (laneIndex: number): Promise<void> => {
    while (next < options.seeds.length) {
      const index = next++
      const seed = options.seeds[index]
      if (seed === undefined) continue
      const result = await screenOne(options, seed, laneIndex)
      results[index] = result
      options.onResult?.(result)
    }
  }
  const lanes = Math.max(1, Math.min(options.parallel, options.seeds.length))
  await Promise.all(Array.from({ length: lanes }, (_, i) => lane(i)))
  return results.flatMap((r) => (r ? [r] : []))
}
