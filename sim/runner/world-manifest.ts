// What the runner does with a world template manifest (sim/worlds/<world>.json, schema in sim/worlds):
// resolve a named place, teleport an agent there, and pick the template folder for a server flavour.
import type { ServerFlavour } from '../../src/config/index.js'
import type { Place, WorldManifest } from '../worlds/index.js'

export { loadWorldManifest } from '../worlds/index.js'
export type { Place, WorldManifest } from '../worlds/index.js'

export type PlaceResult = { ok: true; place: Place } | { ok: false; message: string }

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
