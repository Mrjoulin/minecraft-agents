// World template manifests (sim/worlds/<world>.json): where the template's world folder is and which
// named places a scenario may put agents at. Lane 2 (task P4) extends this format with generated places.
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { ServerFlavour } from '../../src/config/index.js'
import { errorMessage } from '../../src/runtime/index.js'

const DIMENSIONS = ['overworld', 'the_nether', 'the_end'] as const

const PlaceSchema = z.object({
  x: z.number(),
  z: z.number(),
  /** Omitted: stand on the surface (highest motion-blocking block) at x, z. */
  y: z.number().optional(),
  dimension: z.enum(DIMENSIONS).default('overworld'),
})

export const WorldManifestSchema = z.object({
  /** World folder to clone, relative to the repository root. */
  folder: z.string().min(1),
  /** Paper template (main folder; `_nether` and `_the_end` beside it). Omitted: Paper migrates `folder`. */
  paperFolder: z.string().min(1).optional(),
  places: z.record(z.string().min(1), PlaceSchema).default({}),
})

export type Place = z.infer<typeof PlaceSchema>
export type WorldManifest = z.infer<typeof WorldManifestSchema>

export type ManifestResult = { ok: true; manifest: WorldManifest } | { ok: false; message: string }
export type PlaceResult = { ok: true; place: Place } | { ok: false; message: string }

/** Reads and validates `<worldsDir>/<world>.json`. */
export async function loadWorldManifest(worldsDir: string, world: string): Promise<ManifestResult> {
  const file = path.join(worldsDir, `${world}.json`)
  let raw: string
  try {
    raw = await fs.readFile(file, 'utf8')
  } catch (err) {
    return { ok: false, message: `World template "${world}" not found at ${file}: ${errorMessage(err)}` }
  }
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch (err) {
    return { ok: false, message: `World manifest ${file} is not valid JSON: ${errorMessage(err)}` }
  }
  const parsed = WorldManifestSchema.safeParse(json)
  if (!parsed.success)
    return { ok: false, message: `World manifest ${file}: ${z.prettifyError(parsed.error)}` }
  return { ok: true, manifest: parsed.data }
}

export function resolvePlace(manifest: WorldManifest, name: string): PlaceResult {
  const place = manifest.places[name]
  if (place) return { ok: true, place }
  const known = Object.keys(manifest.places).join(', ') || 'none'
  return { ok: false, message: `Unknown place "${name}" (known places: ${known})` }
}

/** Block centre, so an agent does not stand on a block corner. */
const centre = (n: number) => Math.floor(n) + 0.5

/** Loads the chunk of a place so a surface teleport can find the ground; "remove" lets it go again. */
export function forceloadCommand(place: Place, action: 'add' | 'remove'): string {
  return `execute in minecraft:${place.dimension} run forceload ${action} ${Math.floor(place.x)} ${Math.floor(place.z)}`
}

/** The `tp` command (as one `execute`) that puts `agent` at `place`; no y means "on the surface". */
export function teleportCommand(agent: string, place: Place): string {
  const dimension = `minecraft:${place.dimension}`
  const x = centre(place.x)
  const z = centre(place.z)
  if (place.y !== undefined) return `execute in ${dimension} run tp ${agent} ${x} ${place.y} ${z}`
  return `execute in ${dimension} positioned ${x} 0 ${z} positioned over motion_blocking_no_leaves run tp ${agent} ~ ~ ~`
}

/** The template folder a server of this flavour starts from. */
export function templateFolder(manifest: WorldManifest, flavour: ServerFlavour): string {
  return flavour === 'paper' ? (manifest.paperFolder ?? manifest.folder) : manifest.folder
}
