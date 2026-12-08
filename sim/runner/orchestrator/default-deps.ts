// The real adapters of the orchestrator: the scenario runner, the file system, the operating system and
// the scenarios folder. The CLI builds them once and hands them to `prepareBatch` and `runBatch`.
import fs from 'node:fs/promises'
import os from 'node:os'
import type { ServerFlavour } from '../../../src/config/index.js'
import { systemClock } from '../../../src/runtime/index.js'
import { findVariant, variantNames } from '../../variants.js'
import { listWorldEntries } from '../../worlds/index.js'
import { loadScenario, listScenarioFiles } from '../scenario-loader.js'
import { runScenario } from '../run-scenario.js'
import { createDefaultServices } from '../services.js'
import type { RunPaths, ServerSpec } from '../types.js'
import type { BatchDeps } from './run-batch.js'
import type { PrepareEnv } from './prepare-batch.js'
import { createPortAllocator, type PortRange } from './ports.js'
import { createServerTracker } from './server-tracker.js'
import { bytesToMb, createSystemProbe, readFreeMemoryBytes } from './system.js'

export interface DefaultOptions {
  readonly paths: RunPaths
  readonly mcVersion: string
  readonly server: ServerSpec
  readonly portRange: PortRange
  readonly onJobChange?: BatchDeps['onJobChange']
}

/** What `prepareBatch` needs from this machine: scenarios, variants, worlds, free memory and CPUs. */
export async function createPrepareEnv(paths: RunPaths, defaultFlavour: ServerFlavour): Promise<PrepareEnv> {
  const worlds = await listWorldEntries(paths.worldsDir, paths.root)
  return {
    source: {
      load: (ref) => loadScenario(ref, paths.scenariosDir),
      listFiles: () => listScenarioFiles(paths.scenariosDir),
    },
    findVariant,
    variantNames,
    worlds: worlds.entries,
    freeMemoryBytes: await readFreeMemoryBytes(),
    cpus: os.availableParallelism(),
    defaultFlavour,
  }
}

/** The real dependencies of `runBatch`; `onJobChange` is how the CLI shows progress. */
export async function createBatchDeps(options: DefaultOptions): Promise<BatchDeps> {
  const freeMemoryBytes = await readFreeMemoryBytes()
  return {
    runScenario,
    services: createDefaultServices(),
    paths: options.paths,
    mcVersion: options.mcVersion,
    server: options.server,
    clock: systemClock,
    ports: createPortAllocator(options.portRange),
    tracker: createServerTracker({ probe: createSystemProbe() }),
    fs: {
      mkdir: async (dir) => {
        await fs.mkdir(dir)
      },
      ensureDir: async (dir) => {
        await fs.mkdir(dir, { recursive: true })
      },
      writeFile: (file, text) => fs.writeFile(file, text),
      rename: (from, to) => fs.rename(from, to),
    },
    machine: { cpus: os.availableParallelism(), freeMemoryMb: bytesToMb(freeMemoryBytes) },
    onJobChange: options.onJobChange,
  }
}
