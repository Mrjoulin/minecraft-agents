// The phases a run goes through before measuring starts: resolve where it starts, boot the server,
// let the agents join, and prepare the world. Each returns a value; the caller turns problems into an error end.
import path from 'node:path'
import { RUN_FILES } from '../../src/contracts/index.js'
import { CHECKPOINT_AGENTS, loadCheckpoint } from './checkpoints.js'
import { AGENT_JOIN_MS, type Handles, type RunContext } from './run-context.js'
import { connectHost, demoProperties } from './demo.js'
import { prepareServerFolder } from './prepare-server.js'
import {
  BASE_COMMANDS,
  planStarts,
  runCommands,
  startAgent,
  syntheticAgents,
  type StartPlan,
} from './setup.js'
import type { StepResult } from './setup.js'
import { flavourProblem, serverSpecOf } from './server-spec.js'
import type { ServerHandle, WorldRef } from './types.js'
import { loadWorldManifest, templateFolder } from './world-manifest.js'

const SETTLE_MIN_MS = 1_000
const SETTLE_POLL_MS = 250
const SETTLE_TIMEOUT_MS = 20_000
const PASSWORD_LENGTH = 32

export interface StartResolution {
  /** Folder cloned into the run's server folder. */
  readonly worldSource: string
  /** Checkpoint folder whose `agents/` the agent state store restores from; null for template starts. */
  readonly restoreDir: string | null
  readonly names: readonly string[]
  readonly plans: readonly StartPlan[] | null
  /** The template the run starts in: the `--world` override or the scenario's own. */
  readonly world: WorldRef
}

export type Resolved =
  ({ readonly ok: true } & StartResolution) | { readonly ok: false; readonly message: string }

/** Works out the world source and the agents from the scenario's start (template or checkpoint). */
export async function resolveStart(ctx: RunContext): Promise<Resolved> {
  const { scenario } = ctx.loaded
  const { paths } = ctx.options
  const problem = flavourProblem(serverSpecOf(ctx.options).flavour, scenario.tags)
  if (problem) return { ok: false, message: problem }
  if ('checkpoint' in scenario.start) {
    const loaded = await loadCheckpoint(paths.checkpointsDir, scenario.start.checkpoint)
    if (!loaded.ok) return loaded
    const names = Object.keys(loaded.checkpoint.inventories)
    const world = { id: scenario.world, seed: null }
    return { ok: true, worldSource: loaded.worldDir, restoreDir: loaded.dir, names, plans: null, world }
  }
  const worldId = ctx.options.world ?? scenario.world
  const manifest = await loadWorldManifest(paths.worldsDir, worldId)
  if (!manifest.ok) return manifest
  const agents = syntheticAgents(scenario) ?? []
  const planned = planStarts(agents, manifest.manifest)
  if (!planned.ok) return planned
  const worldSource = path.resolve(
    paths.root,
    templateFolder(manifest.manifest, serverSpecOf(ctx.options).flavour),
  )
  const world = { id: worldId, seed: manifest.manifest.seed ?? null }
  const names = agents.map((a) => a.name)
  return { ok: true, worldSource, restoreDir: null, names, plans: planned.plans, world }
}

export type Booted =
  { readonly ok: true; readonly server: ServerHandle } | { readonly ok: false; readonly message: string }

/** Prepares the server folder (world clone, properties, restored agent state) and starts the server. */
export async function bootServer(ctx: RunContext, start: StartResolution): Promise<Booted> {
  const { options, services } = ctx
  const server = serverSpecOf(options)
  const rconPassword = services.randomId(PASSWORD_LENGTH)
  const prepared = await prepareServerFolder({
    serverFolder: ctx.serverFolder,
    templateServerDir: options.paths.serverDir,
    worldSource: start.worldSource,
    server,
    ports: options.ports,
    rconPassword,
    ...demoProperties(options.demo),
    cloneFolder: services.cloneFolder,
  })
  if (!prepared.ok) return prepared
  ctx.say(
    `world cloned (${prepared.clone.method}); starting the ${server.flavour} server on port ${options.ports.game}`,
  )
  if (start.restoreDir) await services.agentState.restore(path.join(start.restoreDir, CHECKPOINT_AGENTS))
  const started = await services.startServer({
    serverFolder: ctx.serverFolder,
    flavour: server.flavour,
    jarPath: server.jarPath,
    logFile: path.join(ctx.runDir, RUN_FILES.serverLog),
    ports: options.ports,
    rconPassword,
    host: connectHost(options.demo),
    startTimeoutMs: ctx.limits.serverStartMs,
    stopTimeoutMs: ctx.limits.serverStopMs,
    signal: ctx.signal,
  })
  if (!started.ok) return { ok: false, message: started.message }
  if (started.server.startMs !== undefined) {
    ctx.log.record('gm', {
      text: `${server.flavour} server ready in ${started.server.startMs} ms`,
      serverStartMs: started.server.startMs,
    })
  }
  return { ok: true, server: started.server }
}

/** Connects the agents: bots for skill scenarios, the team launcher for the others. */
export async function joinAgents(
  ctx: RunContext,
  handles: Handles,
  names: readonly string[],
): Promise<StepResult> {
  const { scenario } = ctx.loaded
  const { services } = ctx
  const server = handles.server
  if (!server) return { ok: false, message: 'no server' }
  if (scenario.kind === 'skill') {
    const connected = await services.connectAgents({
      names,
      host: connectHost(ctx.options.demo),
      port: ctx.options.ports.game,
      mcVersion: ctx.options.mcVersion,
      record: ctx.log.record,
      clock: services.clock,
      timeoutMs: AGENT_JOIN_MS,
      signal: ctx.signal,
    })
    if (!connected.ok) return connected
    handles.agents = connected.agents
    handles.names = connected.agents.map((a) => a.name)
    return { ok: true }
  }
  const launched = await services.teamLauncher.launch({
    scenario: ctx.options.llm ? { ...scenario, llm: ctx.options.llm } : scenario,
    names,
    server: {
      host: connectHost(ctx.options.demo),
      port: ctx.options.ports.game,
      version: ctx.options.mcVersion,
    },
    rcon: server.console,
    record: ctx.log.record,
    clock: services.clock,
    signal: ctx.signal,
    cassette: ctx.options.cassette ?? path.join(ctx.runDir, RUN_FILES.llmCassette),
    variant: ctx.options.variant,
  })
  if (!launched.ok) return { ok: false, message: launched.reason }
  handles.team = launched.session
  handles.names = launched.session.names
  return { ok: true }
}

async function waitUntilSettled(ctx: RunContext, handles: Handles): Promise<StepResult> {
  const { clock } = ctx.services
  await clock.sleep(SETTLE_MIN_MS)
  const deadline = clock.now() + SETTLE_TIMEOUT_MS
  while (handles.agents.some((a) => !a.isSettled())) {
    if (ctx.signal.aborted) return { ok: false, message: 'cancelled while the agents settled' }
    if (clock.now() >= deadline)
      return { ok: false, message: 'an agent did not land on the ground after its teleport' }
    await clock.sleep(SETTLE_POLL_MS)
  }
  return { ok: true }
}

/** Places every agent with its kit (template starts), waits for bots to land, then runs `scenario.setup`. */
export async function prepareWorld(
  ctx: RunContext,
  handles: Handles,
  plans: readonly StartPlan[] | null,
): Promise<StepResult> {
  const server = handles.server
  if (!server) return { ok: false, message: 'no server' }
  for (const plan of plans ?? []) {
    const placed = await startAgent(server.console, ctx.services.clock, plan, ctx.signal)
    if (!placed.ok) return placed
  }
  if (plans && handles.agents.length > 0) {
    const settled = await waitUntilSettled(ctx, handles)
    if (!settled.ok) return settled
  }
  return runCommands(server.console, ctx.loaded.scenario.setup, ctx.signal)
}

/** Difficulty and the deaths counter; before agents join so scenario setup may override them. */
export function applyBaseSetup(ctx: RunContext, server: ServerHandle): Promise<StepResult> {
  return runCommands(server.console, BASE_COMMANDS, ctx.signal)
}
