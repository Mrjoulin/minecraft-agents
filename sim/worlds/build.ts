// Builds one world template: a throwaway server generates the world from its seed, /locate records
// the structures scenarios need, /forceload pre-generates their chunks, then the world is published
// under `worlds/<id>` and the manifest is written to `sim/worlds/<id>.json`.
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ServerConsole } from '../../src/gm/index.js'
import { errorMessage, systemClock } from '../../src/runtime/index.js'
import {
  MC_VERSION,
  WorldManifestSchema,
  saveWorldManifest,
  type Dimension,
  type Place,
  type PregenArea,
  type WorldManifest,
} from './manifest.js'
import {
  STRUCTURE_QUERIES,
  VILLAGE_STRUCTURES,
  locateCommand,
  nearestByDistance,
  parseLocate,
  type LocatedPosition,
} from './locate.js'
import { countChunks, forceloadCommand, planForceload, PREGEN_CHUNKS_PER_COMMAND } from './pregen.js'
import { startWorldServer, type WorldServer } from './server.js'

export const DEFAULT_PREGEN_RADIUS_CHUNKS = 4
const PREGEN_SETTLE_MS = 5000
const PREGEN_PLACE_ORDER = ['stronghold', 'fortress', 'bastion', 'village'] as const

export interface BuildTemplateOptions {
  readonly root: string
  readonly worldsDir: string
  readonly id: string
  readonly seed: number
  /** Where the generated world folder is moved to. */
  readonly outputDir: string
  /** The `folder` value written to the manifest, relative to the repository root. */
  readonly folder: string
  readonly jarPath: string
  readonly gamePort: number
  readonly rconPort: number
  readonly radiusChunks?: number
  readonly force?: boolean
  readonly keepBuild?: boolean
  readonly onProgress?: (line: string) => void
}

export interface BuildTemplateResult {
  readonly manifest: WorldManifest
  readonly manifestFile: string
  readonly worldDir: string
  readonly seconds: number
}

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && 'code' in err
}

async function pathExists(file: string): Promise<boolean> {
  try {
    await fs.access(file)
    return true
  } catch (err) {
    if (isErrnoException(err) && err.code === 'ENOENT') return false
    throw err
  }
}

function secondsSince(started: number): number {
  return Math.round((Date.now() - started) / 100) / 10
}

async function locateOne(
  console: ServerConsole,
  structure: string,
  dimension: Dimension,
): Promise<LocatedPosition> {
  const reply = await console.query(locateCommand(structure, dimension))
  const located = parseLocate(reply)
  if (!located) throw new Error(`Cannot read the ${structure} location from: ${reply}`)
  return located
}

async function locateVillage(
  console: ServerConsole,
): Promise<{ structure: string; located: LocatedPosition }> {
  const candidates: { structure: string; located: LocatedPosition }[] = []
  for (const structure of VILLAGE_STRUCTURES) {
    candidates.push({ structure, located: await locateOne(console, structure, 'overworld') })
  }
  const nearest = nearestByDistance(candidates)
  if (!nearest) throw new Error('The server did not find any village')
  return nearest
}

async function locatePlaces(
  console: ServerConsole,
  progress: (line: string) => void,
): Promise<Record<string, Place>> {
  const places: Record<string, Place> = {}
  for (const query of STRUCTURE_QUERIES) {
    const located = await locateOne(console, query.structure, query.dimension)
    places[query.place] = { x: located.x, z: located.z, dimension: query.dimension }
    progress(`${query.place}: [${located.x}, ${located.z}] (${located.distanceBlocks ?? '?'} blocks)`)
  }
  const village = await locateVillage(console)
  places.village = { x: village.located.x, z: village.located.z, dimension: 'overworld' }
  progress(`village: ${village.structure} at [${village.located.x}, ${village.located.z}]`)
  return places
}

function pregenAreas(places: Readonly<Record<string, Place>>, radiusChunks: number): readonly PregenArea[] {
  return PREGEN_PLACE_ORDER.flatMap((name) => {
    const place = places[name]
    if (!place) return []
    return [{ x: place.x, z: place.z, radiusChunks, dimension: place.dimension }]
  })
}

async function pregenerate(
  console: ServerConsole,
  areas: readonly PregenArea[],
  progress: (line: string) => void,
): Promise<void> {
  const batches = areas.flatMap((area) => planForceload(area, PREGEN_CHUNKS_PER_COMMAND))
  for (const batch of batches) await console.query(forceloadCommand(batch, 'add'))
  progress(`forceloaded ${countChunks(areas)} chunks in ${batches.length} batches; waiting for generation`)
  await systemClock.sleep(PREGEN_SETTLE_MS)
  await console.query('save-all flush')
  for (const batch of batches) await console.query(forceloadCommand(batch, 'remove'))
  await console.query('save-all flush')
}

async function publishWorld(serverDir: string, outputDir: string, force: boolean): Promise<string> {
  if (await pathExists(outputDir)) {
    if (!force) throw new Error(`World folder already exists: ${outputDir} (pass --force to replace it)`)
    await fs.rm(outputDir, { recursive: true, force: true })
  }
  await fs.mkdir(path.dirname(outputDir), { recursive: true })
  await fs.rename(path.join(serverDir, 'world'), outputDir)
  return outputDir
}

/** Generates a template from `seed` and returns the manifest that was written for it. */
export async function buildTemplate(options: BuildTemplateOptions): Promise<BuildTemplateResult> {
  const started = Date.now()
  const progress = options.onProgress ?? (() => undefined)
  const radiusChunks = options.radiusChunks ?? DEFAULT_PREGEN_RADIUS_CHUNKS
  const buildDir = path.join(options.root, 'worlds', '.build', options.id)
  await fs.rm(buildDir, { recursive: true, force: true })
  await fs.mkdir(buildDir, { recursive: true })
  const serverDir = path.join(buildDir, 'server')
  let server: WorldServer | null = null
  let succeeded = false
  try {
    server = await startWorldServer({
      serverDir,
      jarPath: options.jarPath,
      seed: options.seed,
      gamePort: options.gamePort,
      rconPort: options.rconPort,
    })
    progress(`server ready in ${secondsSince(started)} s`)
    const places = await locatePlaces(server.console, progress)
    const pregen = pregenAreas(places, radiusChunks)
    await pregenerate(server.console, pregen, progress)
    await server.stop()
    server = null
    const worldDir = await publishWorld(serverDir, options.outputDir, options.force ?? false)
    const manifest = WorldManifestSchema.parse({
      folder: options.folder,
      seed: options.seed,
      mcVersion: MC_VERSION,
      generatedAt: new Date().toISOString(),
      places,
      pregen,
    })
    const manifestFile = await saveWorldManifest(options.worldsDir, options.id, manifest)
    succeeded = true
    progress(`world ${options.id} published in ${secondsSince(started)} s`)
    return { manifest, manifestFile, worldDir, seconds: secondsSince(started) }
  } catch (err) {
    throw new Error(`World build failed: ${errorMessage(err)}; server log kept at ${serverDir}`, {
      cause: err,
    })
  } finally {
    if (server) await Promise.allSettled([server.stop()])
    if (succeeded && !options.keepBuild) await fs.rm(buildDir, { recursive: true, force: true })
  }
}
