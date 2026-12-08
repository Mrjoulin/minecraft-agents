// The set of world templates a batch may choose from: every manifest in `sim/worlds/`, whether its world
// folder is on this machine, and the rule that turns `--worlds a,b|pool:good` into a list of ids.
import fs from 'node:fs/promises'
import path from 'node:path'
import { errorMessage } from '../../src/runtime/index.js'
import { CANDIDATES_FILE } from './candidates.js'
import { loadWorldManifest, resolveWorldFolder, type WorldManifest } from './manifest.js'

export interface WorldEntry {
  readonly id: string
  readonly manifest: WorldManifest
  /** Whether the template folder exists here (`worlds/` is not in git; `build-missing` makes it). */
  readonly present: boolean
}

export type WorldSelection =
  { readonly ok: true; readonly ids: readonly string[] } | { readonly ok: false; readonly message: string }

const MANIFEST_SUFFIX = '.json'
/** Files in the manifests folder that are not world manifests. */
const NOT_MANIFESTS: ReadonlySet<string> = new Set([CANDIDATES_FILE])

async function folderExists(folder: string): Promise<boolean> {
  try {
    await fs.access(folder)
    return true
  } catch {
    // A missing folder is the answer this function exists to give.
    return false
  }
}

/** Reads every manifest in `worldsDir`; one that does not parse is reported in `problems`, never thrown. */
export async function listWorldEntries(
  worldsDir: string,
  root: string,
): Promise<{ readonly entries: readonly WorldEntry[]; readonly problems: readonly string[] }> {
  let files: string[]
  try {
    files = await fs.readdir(worldsDir)
  } catch (err) {
    return { entries: [], problems: [`Cannot read ${worldsDir}: ${errorMessage(err)}`] }
  }
  const ids = files
    .filter((f) => f.endsWith(MANIFEST_SUFFIX) && !NOT_MANIFESTS.has(f))
    .map((f) => path.basename(f, MANIFEST_SUFFIX))
    .sort()
  const entries: WorldEntry[] = []
  const problems: string[] = []
  for (const id of ids) {
    const loaded = await loadWorldManifest(worldsDir, id)
    if (!loaded.ok) {
      problems.push(loaded.message)
      continue
    }
    const present = await folderExists(resolveWorldFolder(root, loaded.manifest.folder))
    entries.push({ id, manifest: loaded.manifest, present })
  }
  return { entries, problems }
}

/** Ids named by `spec` (`a,b`, a tag such as `pool:good`, or a mix); each id once, in the order given. */
export function selectWorlds(spec: string, entries: readonly WorldEntry[]): WorldSelection {
  const items = spec.split(',').map((item) => item.trim())
  const ids: string[] = []
  for (const item of items) {
    if (item === '') return { ok: false, message: '--worlds has an empty item' }
    const byTag = entries.filter((e) => e.manifest.tags.includes(item))
    const byId = entries.find((e) => e.id === item)
    if (byId) ids.push(byId.id)
    else if (byTag.length > 0) ids.push(...byTag.map((e) => e.id))
    else return { ok: false, message: unknownWorld(item, entries) }
  }
  return { ok: true, ids: [...new Set(ids)] }
}

function unknownWorld(item: string, entries: readonly WorldEntry[]): string {
  const tags = [...new Set(entries.flatMap((e) => e.manifest.tags))].sort()
  const known = entries.map((e) => e.id).join(', ') || 'none'
  return `Unknown world or tag "${item}" (worlds: ${known}; tags: ${tags.join(', ') || 'none'})`
}

/** The names in `needed` that the manifest has no place for. */
export function missingPlaces(manifest: WorldManifest, needed: readonly string[]): readonly string[] {
  return [...new Set(needed)].filter((name) => manifest.places[name] === undefined)
}
