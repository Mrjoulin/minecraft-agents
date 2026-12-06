// Capturing and restoring checkpoints (docs/dragon/06-simulation-and-testing.md §6.3): a saved world plus
// what the agents were carrying, so a later run can start from the same moment.
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ServerFlavour } from '../../src/config/index.js'
import { CheckpointSchema, RUN_FILES, type Checkpoint } from '../../src/contracts/index.js'
import type { ServerConsole } from '../../src/gm/index.js'
import { errorMessage, withTimeout } from '../../src/runtime/index.js'
import { WORLD_FOLDER } from './prepare-server.js'
import { cloneWorld } from './world-layout.js'
import type { AgentStateStore, CheckpointCapture, CloneResult } from './types.js'

const CHECKPOINT_WORLD = 'world'
export const CHECKPOINT_AGENTS = 'agents'
const SAVE_TIMEOUT_MS = 60_000
const SAVED_REPLY = /Saved the game/

export function checkpointId(runId: string, milestone: string | null, n: number): string {
  return `${runId}-${milestone ?? 'manual'}-${n}`
}

export interface CaptureOptions {
  readonly console: ServerConsole
  /** `runs/<id>/server`; its `world` folder (and, for Paper, `world_nether` and `world_the_end`) is copied. */
  readonly serverFolder: string
  readonly flavour: ServerFlavour
  readonly checkpointsDir: string
  readonly id: string
  readonly sourceRun: string
  readonly milestone: string | null
  readonly gameMinutes: number
  readonly createdAtMs: number
  readonly inventories: Checkpoint['inventories']
  readonly store: AgentStateStore
  readonly cloneFolder: (from: string, to: string) => Promise<CloneResult>
}

async function saveWorld(console_: ServerConsole): Promise<string | null> {
  await console_.query('save-off')
  const reply = await withTimeout(console_.query('save-all flush'), SAVE_TIMEOUT_MS, 'save-all flush')
  return SAVED_REPLY.test(reply) ? null : `the server did not confirm the save: ${reply.slice(0, 120)}`
}

async function writeCheckpoint(o: CaptureOptions, dir: string): Promise<Checkpoint> {
  const world = path.join(o.serverFolder, WORLD_FOLDER)
  await cloneWorld(o.flavour, world, path.join(dir, CHECKPOINT_WORLD), o.cloneFolder)
  const agentsDir = path.join(dir, CHECKPOINT_AGENTS)
  await fs.mkdir(agentsDir, { recursive: true })
  await o.store.capture(agentsDir)
  const checkpoint = CheckpointSchema.parse({
    id: o.id,
    milestone: o.milestone,
    sourceRun: o.sourceRun,
    createdAt: new Date(o.createdAtMs).toISOString(),
    gameMinutes: o.gameMinutes,
    inventories: o.inventories,
  })
  await fs.writeFile(path.join(dir, RUN_FILES.checkpoint), JSON.stringify(checkpoint, null, 2) + '\n')
  return checkpoint
}

/** save-off, flush, copy the world, save agent state, write checkpoint.json, save-on (always). */
export async function captureCheckpoint(o: CaptureOptions): Promise<CheckpointCapture> {
  const dir = path.join(o.checkpointsDir, o.id)
  try {
    await fs.access(dir)
    return { ok: false, message: `checkpoint ${o.id} already exists` }
  } catch {
    // No such folder is the normal case: the id is free.
  }
  let result: CheckpointCapture
  try {
    const unsaved = await saveWorld(o.console)
    result = unsaved
      ? { ok: false, message: unsaved }
      : { ok: true, checkpoint: await writeCheckpoint(o, dir) }
  } catch (err) {
    result = { ok: false, message: `checkpoint ${o.id} failed: ${errorMessage(err)}` }
  }
  try {
    await o.console.query('save-on')
  } catch (err) {
    return { ok: false, message: `could not turn saving back on: ${errorMessage(err)}` }
  }
  return result
}

export type CheckpointLoad =
  | { readonly ok: true; readonly checkpoint: Checkpoint; readonly dir: string; readonly worldDir: string }
  | { readonly ok: false; readonly message: string }

/** Reads `checkpoints/<id>/checkpoint.json` and checks that the world folder is there. */
export async function loadCheckpoint(checkpointsDir: string, id: string): Promise<CheckpointLoad> {
  const dir = path.join(checkpointsDir, id)
  let text: string
  try {
    text = await fs.readFile(path.join(dir, RUN_FILES.checkpoint), 'utf8')
  } catch (err) {
    return { ok: false, message: `Checkpoint "${id}" not found in ${checkpointsDir}: ${errorMessage(err)}` }
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (err) {
    return {
      ok: false,
      message: `Checkpoint "${id}" has an unreadable checkpoint.json: ${errorMessage(err)}`,
    }
  }
  const parsed = CheckpointSchema.safeParse(json)
  if (!parsed.success) return { ok: false, message: `Checkpoint "${id}" is invalid: ${parsed.error.message}` }
  return { ok: true, checkpoint: parsed.data, dir, worldDir: path.join(dir, CHECKPOINT_WORLD) }
}
