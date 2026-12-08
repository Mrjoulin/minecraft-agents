// Rebuilds the templates whose manifest names a seed but whose world folder is not on this machine.
// `worlds/` is not in git, so a fresh checkout (the nightly runner, a new team member) runs this once.
import path from 'node:path'
import { listWorldEntries } from './catalogue.js'
import { DEFAULT_PREGEN_RADIUS_CHUNKS, buildTemplate } from './build.js'
import { POOL_TAGS } from './manifest.js'

export interface BuildMissingOptions {
  readonly root: string
  readonly worldsDir: string
  readonly templateRoot: string
  readonly jarPath: string
  readonly gamePort: number
  readonly rconPort: number
  readonly radiusChunks?: number
  readonly onProgress?: (line: string) => void
}

export interface BuildMissingResult {
  readonly built: readonly string[]
  /** Manifests without a seed (hand-made worlds) whose folder is missing: nothing to rebuild from. */
  readonly unbuildable: readonly string[]
}

/** Builds every missing template in turn; stops at the first build that fails. */
export async function buildMissingWorlds(options: BuildMissingOptions): Promise<BuildMissingResult> {
  const progress = options.onProgress ?? (() => undefined)
  const { entries } = await listWorldEntries(options.worldsDir, options.root)
  const built: string[] = []
  const unbuildable: string[] = []
  for (const entry of entries.filter((e) => !e.present)) {
    const { seed, tags, pregen } = entry.manifest
    if (seed === undefined) {
      unbuildable.push(entry.id)
      continue
    }
    progress(`building ${entry.id} (seed ${seed})`)
    await buildTemplate({
      root: options.root,
      worldsDir: options.worldsDir,
      id: entry.id,
      seed,
      tags,
      lenient: tags.includes(POOL_TAGS.control),
      outputDir: path.join(options.templateRoot, entry.id),
      folder: entry.manifest.folder,
      jarPath: options.jarPath,
      gamePort: options.gamePort,
      rconPort: options.rconPort,
      radiusChunks: options.radiusChunks ?? pregen[0]?.radiusChunks ?? DEFAULT_PREGEN_RADIUS_CHUNKS,
      onProgress: progress,
    })
    built.push(entry.id)
  }
  return { built, unbuildable }
}
