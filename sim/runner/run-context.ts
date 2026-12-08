// What every phase of one run shares: the options and adapters, the run's folder, log and signal,
// and the handles that teardown must release.
import path from 'node:path'
import type { RunLog } from '../../src/telemetry/index.js'
import type { RunEnd } from './end-state.js'
import type { RunTracker } from './tracker.js'
import type {
  LoadedScenario,
  RunAgent,
  RunLimits,
  RunOptions,
  RunServices,
  ServerHandle,
  TeamSession,
  WorldRef,
} from './types.js'

export const DEFAULT_LIMITS: RunLimits = Object.freeze({
  pollMs: 2_000,
  serverStartMs: 120_000,
  serverStopMs: 60_000,
  actStopMs: 5_000,
  wallCapMs: null,
})

export const DEFAULT_PORTS = Object.freeze({ game: 25600, rcon: 25601 })
const SERVER_FOLDER = 'server'
export const AGENT_JOIN_MS = 60_000

export interface RunContext {
  readonly options: RunOptions
  readonly services: RunServices
  readonly loaded: LoadedScenario
  readonly runId: string
  readonly runDir: string
  readonly serverFolder: string
  readonly log: RunLog
  readonly tracker: RunTracker
  readonly signal: AbortSignal
  readonly limits: RunLimits
  readonly say: (line: string) => void
}

/** What is alive during a run, filled in as phases succeed so teardown releases exactly that. */
export interface Handles {
  server: ServerHandle | null
  agents: readonly RunAgent[]
  team: TeamSession | null
  names: readonly string[]
  startTicks: number
  checkpoint: string | null
  checkpointCount: number
  /** Set once the start is resolved; the result records it. */
  world: WorldRef | null
}

export function createHandles(): Handles {
  return {
    server: null,
    agents: [],
    team: null,
    names: [],
    startTicks: 0,
    checkpoint: null,
    checkpointCount: 0,
    world: null,
  }
}

/** How a run ended and what it measured; the result file is built from this. */
export interface Outcome {
  readonly end: RunEnd
  readonly gameMinutes: number
  readonly deaths: number
}

export function serverFolderOf(runDir: string): string {
  return path.join(runDir, SERVER_FOLDER)
}
