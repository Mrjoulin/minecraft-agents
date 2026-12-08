// World template manifests (sim/worlds/<id>.json): the seed, the generated world folder and the
// named places recorded with /locate. The one schema of these files: the template builder and the
// scenario runner (sim/runner/world-manifest.ts) both read it.
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { errorMessage } from '../../src/runtime/index.js'

export const MC_VERSION = '1.21.4'
export const DIMENSIONS = ['overworld', 'the_nether', 'the_end'] as const
/** Tags of the pool: screened worlds, and the unfiltered worlds that show a result does not need a good map. */
export const POOL_TAGS = Object.freeze({ good: 'pool:good', control: 'pool:control' })
export const WORLD_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/

const relativeFolder = z
  .string()
  .min(1)
  .refine((value) => !path.isAbsolute(value), {
    error: 'folder must be relative to the repository root',
  })
  .refine((value) => !value.split(/[\\/]/).includes('..'), {
    error: 'folder must stay inside the repository',
  })

export const PlaceSchema = z.object({
  x: z.number(),
  z: z.number(),
  /** Omitted: stand on the surface (highest motion-blocking block) at x, z. */
  y: z.number().optional(),
  dimension: z.enum(DIMENSIONS).default('overworld'),
})

export const PregenAreaSchema = z.object({
  x: z.number(),
  z: z.number(),
  radiusChunks: z.number().int().min(1).max(64),
  dimension: z.enum(DIMENSIONS).default('overworld'),
})

/** A Minecraft seed is a signed 64-bit integer; it overflows JS numbers, so it is kept as decimal text. */
const SEED_PATTERN = /^-?\d{1,19}$/
const MIN_SEED = -(2n ** 63n)
const MAX_SEED = 2n ** 63n - 1n

/** True for decimal text that fits a signed 64-bit integer. */
export function isValidSeed(text: string): boolean {
  if (!SEED_PATTERN.test(text)) return false
  const value = BigInt(text)
  return value >= MIN_SEED && value <= MAX_SEED
}

/** Old manifests wrote the seed as an integer; both forms parse, and the text form is what the code sees. */
export const SeedSchema = z
  .union([z.string(), z.number().int()])
  .transform((value) => String(value))
  .refine(isValidSeed, { error: 'seed must be a signed 64-bit integer' })

/** Straight-line distances in blocks from the world spawn to each place (Nether places from spawn / 8). */
const StatsSchema = z.record(z.string().min(1), z.number().min(0))

export const WorldManifestSchema = z.object({
  /** World folder to clone, relative to the repository root. */
  folder: relativeFolder,
  /** Paper template (main folder; `_nether` and `_the_end` beside it). Omitted: Paper migrates `folder`. */
  paperFolder: relativeFolder.optional(),
  /** Seed the template was generated from, as decimal text; absent for hand-made manifests such as local.json. */
  seed: SeedSchema.optional(),
  /** Free labels for choosing worlds: `pool:good` (screened for test runs), `pool:control` (unfiltered). */
  tags: z.array(z.string().regex(/^[a-z0-9][a-z0-9:_-]*$/, 'lower-case tag')).default([]),
  /** Distances from spawn, recorded by the builder; see `StatsSchema`. */
  stats: StatsSchema.optional(),
  mcVersion: z
    .string()
    .regex(/^\d+\.\d+(?:\.\d+)?$/)
    .default(MC_VERSION),
  generatedAt: z.iso.datetime().optional(),
  places: z.record(z.string().min(1), PlaceSchema).default({}),
  pregen: z.array(PregenAreaSchema).default([]),
})

export type Dimension = (typeof DIMENSIONS)[number]
export type Place = z.infer<typeof PlaceSchema>
export type PregenArea = z.infer<typeof PregenAreaSchema>
export type WorldManifest = z.infer<typeof WorldManifestSchema>

export type ManifestResult = { ok: true; manifest: WorldManifest } | { ok: false; message: string }

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && 'code' in err
}

/** Loads and validates `<worldsDir>/<id>.json`; the file name is the world id. */
export async function loadWorldManifest(worldsDir: string, id: string): Promise<ManifestResult> {
  if (!WORLD_ID_PATTERN.test(id)) return { ok: false, message: `Invalid world id "${id}"` }
  const file = path.join(worldsDir, `${id}.json`)
  let raw: string
  try {
    raw = await fs.readFile(file, 'utf8')
  } catch (err) {
    if (!isErrnoException(err) || err.code !== 'ENOENT') {
      return { ok: false, message: `Cannot read ${file}: ${errorMessage(err)}` }
    }
    return { ok: false, message: `World manifest ${file} not found` }
  }
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch (err) {
    return { ok: false, message: `World manifest ${file} is not valid JSON: ${errorMessage(err)}` }
  }
  const parsed = WorldManifestSchema.safeParse(json)
  if (!parsed.success) {
    return { ok: false, message: `World manifest ${file}: ${z.prettifyError(parsed.error)}` }
  }
  return { ok: true, manifest: parsed.data }
}

/** Writes a manifest as two-space JSON; returns the file path. */
export async function saveWorldManifest(
  worldsDir: string,
  id: string,
  manifest: WorldManifest,
): Promise<string> {
  if (!WORLD_ID_PATTERN.test(id)) throw new Error(`Invalid world id "${id}"`)
  await fs.mkdir(worldsDir, { recursive: true })
  const file = path.join(worldsDir, `${id}.json`)
  await fs.writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return file
}

/** Resolves a manifest folder against the repository root and refuses paths that escape it. */
export function resolveWorldFolder(root: string, folder: string): string {
  const resolved = path.resolve(root, folder)
  const relative = path.relative(root, resolved)
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`World folder escapes the repository: ${folder}`)
  }
  return resolved
}
