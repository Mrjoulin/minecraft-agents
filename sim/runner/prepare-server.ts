// Builds the folder one run's server starts in: eula, server.properties and a clone of the world.
// The template server folder and the world source are only read.
import fs from 'node:fs/promises'
import path from 'node:path'
import { errorMessage } from '../../src/runtime/index.js'
import { assertInside } from './clone-folder.js'
import { linkPaperCache } from './paper-cache.js'
import { writePaperConfig } from './paper-config.js'
import { LEAN_PROFILE, renderProperties, runOverrides } from './properties.js'
import type { CloneResult, RunPorts, ServerSpec } from './types.js'
import { cloneWorld, worldClonePlan } from './world-layout.js'

export const WORLD_FOLDER = 'world'

export interface PrepareOptions {
  /** `runs/<id>/server`. */
  readonly serverFolder: string
  /** Template server folder holding `server.properties` (optional) and `server.jar`. */
  readonly templateServerDir: string
  /** World folder to clone into `<serverFolder>/world`. */
  readonly worldSource: string
  /** Flavour decides which world folders are cloned and whether Paper config is written. */
  readonly server: ServerSpec
  readonly ports: RunPorts
  readonly rconPassword: string
  /** Demo run: `server-ip` and `view-distance` overrides (null keeps the lean profile's). */
  readonly serverIp?: string | null
  readonly viewDistance?: number | null
  readonly opPermissionLevel?: number
  readonly cloneFolder: (from: string, to: string) => Promise<CloneResult>
}

export type Prepared = { ok: true; clone: CloneResult } | { ok: false; message: string }

async function readTemplateProperties(templateServerDir: string): Promise<string> {
  const file = path.join(templateServerDir, 'server.properties')
  try {
    return await fs.readFile(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw new Error(`Cannot read ${file}: ${errorMessage(err)}`, { cause: err })
  }
}

async function preparePaper(options: PrepareOptions): Promise<void> {
  const simulationDistance = Number(LEAN_PROFILE['simulation-distance'])
  await writePaperConfig(options.serverFolder, { simulationDistance })
  await linkPaperCache(options.templateServerDir, options.serverFolder)
}

/** Writes the run's server folder. Returns a message instead of throwing when the world source is missing. */
export async function prepareServerFolder(options: PrepareOptions): Promise<Prepared> {
  try {
    await fs.access(options.worldSource)
  } catch {
    return { ok: false, message: `World source ${options.worldSource} does not exist` }
  }
  await fs.mkdir(options.serverFolder, { recursive: true })
  await fs.writeFile(path.join(options.serverFolder, 'eula.txt'), 'eula=true\n')
  const base = await readTemplateProperties(options.templateServerDir)
  const properties = renderProperties(
    base,
    runOverrides({
      gamePort: options.ports.game,
      rconPort: options.ports.rcon,
      rconPassword: options.rconPassword,
      serverIp: options.serverIp,
      viewDistance: options.viewDistance,
      opPermissionLevel: options.opPermissionLevel,
    }),
  )
  await fs.writeFile(path.join(options.serverFolder, 'server.properties'), properties, { mode: 0o600 })
  if (options.server.flavour === 'paper') await preparePaper(options)
  const world = path.join(options.serverFolder, WORLD_FOLDER)
  for (const target of worldClonePlan(options.server.flavour, options.worldSource, world)) {
    assertInside(options.serverFolder, target.to)
    await fs.rm(target.to, { recursive: true, force: true })
  }
  const clone = await cloneWorld(options.server.flavour, options.worldSource, world, options.cloneFolder)
  return { ok: true, clone }
}
