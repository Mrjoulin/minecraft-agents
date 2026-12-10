// Types shared by the runner's parts: options, the adapters a run is wired from and the context
// skill scenarios receive. Adapters are interfaces so tests (and later the orchestrator) can swap them.
import type {
  Body,
  Checkpoint,
  MilestoneReached,
  RecordEvent,
  RunResult,
  Scenario,
  LlmMode,
} from '../../src/contracts/index.js'
import type { ServerConsole } from '../../src/gm/index.js'
import type { Clock } from '../../src/runtime/index.js'
import type { ServerFlavour } from '../../src/config/index.js'
import type { SkillAccess, SkillInvocation, SkillInvokerFactory } from './skill-invoker.js'

/** Where the runner reads templates from and writes runs to. All absolute. */
export interface RunPaths {
  readonly root: string
  readonly runsDir: string
  readonly checkpointsDir: string
  readonly worldsDir: string
  readonly scenariosDir: string
  /** Template server folder: `server.jar` and `server.properties`. Its world is never touched. */
  readonly serverDir: string
}

/** Which server a run starts: the flavour (vanilla or Paper) and the jar that runs it. */
export interface ServerSpec {
  readonly flavour: ServerFlavour
  /** Absolute path of the jar `java -jar` starts. */
  readonly jarPath: string
}

/** The world template a run started in: its id and the Minecraft seed (decimal text) when the manifest has one. */
export interface WorldRef {
  readonly id: string
  readonly seed: string | null
}

export interface RunPorts {
  readonly game: number
  readonly rcon: number
}

export interface RunLimits {
  /** Pause between measurements. */
  readonly pollMs: number
  /** How long the server may take to print "Done". */
  readonly serverStartMs: number
  /** How long a clean `stop` may take before the process is killed. */
  readonly serverStopMs: number
  /** How long a skill scenario gets to return after it is told to stop. */
  readonly actStopMs: number
  /** Wall-clock cap; default is twice the game-time timeout plus a minute. */
  readonly wallCapMs: number | null
}

/**
 * Settings of an assisted demo run (watched by people in spectator mode). The world rules are a Game Master
 * assist: a run with them is logged as assisted and never counts as success.
 */
export interface DemoSettings {
  /** Easy, keepInventory, always day, immediate respawn, no phantoms (logged as one `gm.assist`). */
  readonly worldRules: boolean
  /** Address the server listens on for spectators (`server-ip`); null keeps 127.0.0.1. */
  readonly publicHost: string | null
  /** `view-distance` for spectators; null keeps the lean profile's value. */
  readonly viewDistance: number | null
  /** Players who are not on the team are put into spectator mode when they join. */
  readonly spectators: boolean
  /**
   * Watchers made server operators when they join, so they can `/tp` and `/gamemode` themselves. They get
   * permission level 2 (no `/stop`, `/op` or `/ban`). Absent or empty: nobody is made an operator.
   */
  readonly operators?: readonly string[]
}

export interface RunOptions {
  /** Assisted demo run: world rules and spectator support; absent for normal runs. */
  readonly demo?: DemoSettings
  /** Scenario id (searched in `scenariosDir`), a path to a scenario module, or an already loaded scenario. */
  readonly scenario: string | LoadedScenario
  readonly variant?: string
  readonly seed?: number | null
  /** World template to start in instead of the scenario's own (`--world`); every place the scenario names must exist there. */
  readonly world?: string | null
  readonly ports: RunPorts
  readonly paths: RunPaths
  readonly mcVersion: string
  /** Flavour and jar of the server; default is the vanilla `server.jar` in `paths.serverDir`. */
  readonly server?: ServerSpec
  /** Overrides the scenario's `llm` mode for a team run (e.g. `stub` or `replay` while no model is live). */
  readonly llm?: LlmMode
  /** The LLM tape to replay from; without it a team run records to `llm-cassette.jsonl` in its run folder. */
  readonly cassette?: string
  /** Keep `runs/<id>/server/` (the world clone) after the run; it is deleted by default. */
  readonly keepServer?: boolean
  /** Capture a checkpoint just before the server stops. */
  readonly checkpointAtEnd?: boolean
  readonly limits?: Partial<RunLimits>
  readonly signal?: AbortSignal
  /** One-line progress messages; the runner itself prints nothing. */
  readonly log?: (line: string) => void
}

export type RunReport =
  | {
      readonly ok: true
      readonly result: RunResult
      readonly runDir: string
      readonly resultPath: string
      /** Milliseconds from starting the server process to its "Done" line; null if it never got that far. */
      readonly serverStartMs: number | null
    }
  | { readonly ok: false; readonly message: string }

/** A running server and the ways to talk to it. */
export interface ServerHandle {
  /** Process id of the server, for the orchestrator's memory sampling and cleanup; absent in fakes. */
  readonly pid?: number
  /** Milliseconds from spawning the process to the "Done" line; absent in fakes. */
  readonly startMs?: number
  readonly console: ServerConsole
  /** Waits until the server log has a line matching `pattern`. */
  readonly waitForLog: (pattern: RegExp, timeoutMs: number, signal?: AbortSignal) => Promise<LogWait>
  /** `stop` over RCON, then waits for the process; kills it after the timeout. Never throws. */
  readonly stop: () => Promise<StopResult>
}

export type LogWait = 'found' | 'timeout' | 'exited' | 'aborted'

export interface StopResult {
  readonly graceful: boolean
  readonly note: string | null
}

export interface ServerStartOptions {
  readonly serverFolder: string
  readonly flavour: ServerFlavour
  readonly jarPath: string
  readonly logFile: string
  readonly ports: RunPorts
  readonly rconPassword: string
  /** Host RCON connects to; absent means 127.0.0.1 (a demo run with a public `server-ip` sets it). */
  readonly host?: string
  readonly startTimeoutMs: number
  readonly stopTimeoutMs: number
  readonly signal: AbortSignal
}

export type ServerStart = { ok: true; server: ServerHandle } | { ok: false; message: string }

/** An agent the runner connected itself (skill scenarios). */
export interface RunAgent {
  readonly name: string
  readonly body: Body
  /** Available when this connected body exposes the S1 registry. */
  readonly skillAccess?: SkillAccess
  /** True when the agent stands on the ground (after a teleport). */
  readonly isSettled: () => boolean
  readonly close: () => void
}

export interface ConnectOptions {
  readonly names: readonly string[]
  /** Server host; absent means 127.0.0.1. */
  readonly host?: string
  readonly port: number
  readonly mcVersion: string
  readonly record: RecordEvent
  readonly clock: Clock
  readonly timeoutMs: number
  readonly signal: AbortSignal
}

export type AgentsConnect = { ok: true; agents: readonly RunAgent[] } | { ok: false; message: string }

/** What a skill scenario's `act` receives. */
export interface SkillScenarioContext {
  readonly names: readonly string[]
  /** The bodies of the connected agents by name. */
  readonly agents: Readonly<Record<string, Body>>
  readonly rcon: ServerConsole
  readonly clock: Clock
  readonly record: RecordEvent
  readonly signal: AbortSignal
  /**
   * Runs the named skill for `agent` and resolves with its result (a failing skill is a value, not a throw).
   * Throws `SkillUnavailableError` when the skill is not registered, which ends the run as `error`.
   */
  readonly invokeSkill: (agent: string, name: string, args?: unknown) => Promise<SkillInvocation>
}

export type SkillAct = (ctx: SkillScenarioContext) => Promise<void>

/** Everything the runner needs from a scenario module. */
export interface LoadedScenario {
  readonly scenario: Scenario
  readonly act: SkillAct | null
  readonly file: string
}

export type ScenarioLoad = { ok: true; loaded: LoadedScenario } | { ok: false; message: string }

/** What the runner hands a team launcher: team scenarios need the agent runtime (tasks A1, A3, A4). */
export interface TeamLaunchContext {
  readonly scenario: Scenario
  readonly names: readonly string[]
  readonly server: { readonly host: string; readonly port: number; readonly version: string }
  readonly rcon: ServerConsole
  readonly record: RecordEvent
  readonly clock: Clock
  readonly signal: AbortSignal
  /** The tape the team's LLM client records to (live, record) or replays from (replay, replay-or-live). */
  readonly cassette: string
  /** The run's variant name; the launcher applies its agent-setup overrides (sim/variants.ts). */
  readonly variant?: string
}

/** Connected team, minds not yet running. */
export interface TeamSession {
  readonly names: readonly string[]
  /** The cause the agent's body saw for its oldest unreported death, or null (used for `death` events). */
  readonly deathCause?: (agent: string) => string | null
  readonly start: () => void
  readonly close: () => Promise<void>
}

type TeamLaunch = { ok: true; session: TeamSession } | { ok: false; reason: string }

export interface TeamLauncher {
  readonly launch: (ctx: TeamLaunchContext) => Promise<TeamLaunch>
}

export interface MeasureInput {
  /** Milestone ids from `scenario.measure`. */
  readonly measure: readonly string[]
  /** Ids already reached in this run, so a measurer can skip reading for them. */
  readonly reached: ReadonlySet<string>
  readonly agents: readonly string[]
  readonly console: ServerConsole
  readonly gameMs: number
  readonly signal: AbortSignal
}

/** Reads the game state and reports newly reached milestones (`createGameMeasurer` is the real one). */
export interface Measurer {
  readonly poll: (input: MeasureInput) => Promise<readonly MilestoneReached[]>
}

/** Saves and restores what lives outside the world: agent memories, plans, mission queues (lane 4). */
export interface AgentStateStore {
  readonly capture: (dir: string) => Promise<void>
  readonly restore: (dir: string) => Promise<void>
}

export interface CloneResult {
  readonly method: 'clone' | 'copy'
}

/** The adapters a run is wired from. `createDefaultServices` builds the real ones. */
export interface RunServices {
  readonly clock: Clock
  /** `n` random lowercase letters and digits. */
  readonly randomId: (n: number) => string
  readonly startServer: (options: ServerStartOptions) => Promise<ServerStart>
  readonly connectAgents: (options: ConnectOptions) => Promise<AgentsConnect>
  readonly cloneFolder: (from: string, to: string) => Promise<CloneResult>
  readonly teamLauncher: TeamLauncher
  readonly measurer: Measurer
  readonly agentState: AgentStateStore
  /** Resolves skill-scenario calls by name using a connected body's registry when available. */
  readonly createSkillInvoker: SkillInvokerFactory
}

export type CheckpointCapture =
  { readonly ok: true; readonly checkpoint: Checkpoint } | { readonly ok: false; readonly message: string }
