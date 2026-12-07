// Which world folders a server flavour keeps, and cloning them as one world.
//
// Vanilla keeps one folder (`world`, with `DIM-1` and `DIM1` inside). Paper keeps three siblings:
// `world`, `world_nether` and `world_the_end`. A "world source" is the path of the main folder; for
// Paper its two companions sit next to it under the same name plus a suffix, so the same rule works
// for a template (`world-backup`, `world-backup_nether`), a checkpoint (`checkpoints/<id>/world`,
// `.../world_nether`) and a run (`runs/<id>/server/world`, `.../world_nether`).
import fs from 'node:fs/promises'
import type { ServerFlavour } from '../../src/config/index.js'
import type { CloneResult } from './types.js'

/** Folder-name suffixes of Paper's extra dimension folders, appended to the main world's name. */
const PAPER_DIMENSION_SUFFIXES: readonly string[] = Object.freeze(['_nether', '_the_end'])

export interface WorldClone {
  readonly from: string
  readonly to: string
  /** An optional folder is skipped when the source has none (a world never visited in that dimension). */
  readonly optional: boolean
}

/** Every folder to copy to turn the world at `from` into the world at `to`; the main folder comes first. */
export function worldClonePlan(flavour: ServerFlavour, from: string, to: string): readonly WorldClone[] {
  const main: WorldClone = { from, to, optional: false }
  if (flavour !== 'paper') return [main]
  const companions = PAPER_DIMENSION_SUFFIXES.map((suffix) => ({
    from: `${from}${suffix}`,
    to: `${to}${suffix}`,
    optional: true,
  }))
  return [main, ...companions]
}

async function exists(file: string): Promise<boolean> {
  try {
    await fs.access(file)
    return true
  } catch {
    // "Cannot be accessed" is the answer this function exists to give.
    return false
  }
}

/** Clones the world at `from` to `to` (none of the targets may exist); returns how the main folder was cloned. */
export async function cloneWorld(
  flavour: ServerFlavour,
  from: string,
  to: string,
  cloneFolder: (from: string, to: string) => Promise<CloneResult>,
): Promise<CloneResult> {
  const [main, ...rest] = worldClonePlan(flavour, from, to)
  if (!main) throw new Error('a world clone plan always has a main folder')
  const result = await cloneFolder(main.from, main.to)
  for (const extra of rest) {
    if (extra.optional && !(await exists(extra.from))) continue
    await cloneFolder(extra.from, extra.to)
  }
  return result
}
