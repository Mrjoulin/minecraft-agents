// `sim/worlds/candidates.json`: the seeds that were considered for the pool, where each came from and what
// the screening found. It is in git so a pool can be reviewed and rebuilt; `screen --candidates` fills the results.
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { errorMessage } from '../../src/runtime/index.js'
import { SeedSchema } from './manifest.js'
import type { ScreenResult } from './screen.js'

export const CANDIDATES_FILE = 'candidates.json'

const ScreeningSchema = z.object({
  pass: z.boolean(),
  failures: z.array(z.string()),
  score: z.number().nullable(),
  spawn: z.object({ x: z.number(), z: z.number() }).nullable(),
  spawnDry: z.boolean().nullable(),
  /** Blocks from spawn to each structure found (Nether ones from the portal exit under spawn). */
  stats: z.record(z.string(), z.number()),
  error: z.string().nullable().default(null),
  screenedAt: z.iso.datetime(),
})

const CandidateSchema = z.object({
  seed: SeedSchema,
  /** Page the seed was listed on, or `random` for a seed that was drawn to fill the list. */
  source: z.string().min(1),
  /** What the list said about the seed, copied as claimed and not checked. */
  claimed: z.string().default(''),
  /** Why a seed that passed screening is not in the pool (or any other remark); empty otherwise. */
  note: z.string().default(''),
  /** The pool world built from it, once built. */
  worldId: z.string().nullable().default(null),
  screening: ScreeningSchema.nullable().default(null),
})

export const CandidatesFileSchema = z.object({ candidates: z.array(CandidateSchema) })

export type CandidatesFile = z.infer<typeof CandidatesFileSchema>

export async function loadCandidates(worldsDir: string): Promise<CandidatesFile> {
  const file = path.join(worldsDir, CANDIDATES_FILE)
  try {
    return CandidatesFileSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')))
  } catch (err) {
    throw new Error(`Cannot read ${file}: ${errorMessage(err)}`, { cause: err })
  }
}

export async function saveCandidates(worldsDir: string, data: CandidatesFile): Promise<string> {
  const file = path.join(worldsDir, CANDIDATES_FILE)
  await fs.writeFile(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  return file
}

/** The candidate seeds that still need a screening (or all of them with `rescreen`). */
export function seedsToScreen(file: CandidatesFile, rescreen: boolean): readonly string[] {
  return file.candidates.filter((c) => rescreen || c.screening === null).map((c) => c.seed)
}

/** A copy of the file with each result stored on its candidate; results for unknown seeds are ignored. */
export function withScreenings(
  file: CandidatesFile,
  results: readonly ScreenResult[],
  screenedAt: string,
): CandidatesFile {
  const bySeed = new Map(results.map((r) => [r.seed, r]))
  return {
    candidates: file.candidates.map((candidate) => {
      const result = bySeed.get(candidate.seed)
      if (!result) return candidate
      const { pass, failures, score } = result.verdict
      const screening = {
        pass,
        failures: [...failures],
        score,
        spawn: result.spawn,
        spawnDry: result.spawnDry,
        stats: { ...result.stats },
        error: result.error,
        screenedAt,
      }
      return { ...candidate, screening }
    }),
  }
}
