// Runs one scenario end to end: server, agents, measuring, result. `runScenario` is what the CLI and
// the parallel orchestrator (P6) call; it takes the ports and paths of the run as parameters.
import fs from 'node:fs/promises'
import path from 'node:path'
import { RUN_FILES } from '../../src/contracts/index.js'
import { assertInside } from './clone-folder.js'
import { errorMessage } from '../../src/runtime/index.js'
import { createRunLog } from '../../src/telemetry/index.js'
import { overridesOf, workerNames } from '../variants.js'
import { fetchGameTicks } from './game-state.js'
import { runPollLoop } from './poll-loop.js'
import {
  DEFAULT_LIMITS,
  createHandles,
  serverFolderOf,
  type Handles,
  type Outcome,
  type RunContext,
} from './run-context.js'
import { mirrorSpeechToChat } from './chat-mirror.js'
import { applyDemoRules } from './demo.js'
import { startSpectatorWatcher } from './spectators.js'
import { saveCheckpoint, startAct } from './run-actions.js'
import { applyBaseSetup, bootServer, joinAgents, prepareWorld, resolveStart } from './run-phases.js'
import { buildResult, errorEnd, writeResult } from './result.js'
import { makeRunId, RUN_ID_SUFFIX_LENGTH } from './run-id.js'
import { createDefaultServices } from './services.js'
import { loadScenario } from './scenario-loader.js'
import { trackRun } from './tracker.js'
import type { LoadedScenario, RunOptions, RunReport, RunServices } from './types.js'

const failed = (reason: string): Outcome => ({ end: errorEnd(reason), gameMinutes: 0, deaths: 0 })

/** Boot, join, prepare, then measure. Returns an error outcome for any phase that fails. */
async function drive(ctx: RunContext, handles: Handles): Promise<Outcome> {
  const start = await resolveStart(ctx)
  if (!start.ok) return failed(start.message)
  handles.world = start.world
  const booted = await bootServer(ctx, start)
  if (!booted.ok) return failed(booted.message)
  handles.server = booted.server
  const base = await applyBaseSetup(ctx, booted.server)
  if (!base.ok) return failed(base.message)
  // A variant's worker count only means something on a team run; skill scenarios keep every agent.
  const teamRun = ctx.loaded.scenario.kind !== 'skill'
  const names = teamRun
    ? workerNames(start.names, ctx.loaded.scenario.team.commander, overridesOf(ctx.options.variant))
    : start.names
  const plans = teamRun && start.plans ? start.plans.filter((plan) => names.includes(plan.name)) : start.plans
  const joined = await joinAgents(ctx, handles, names)
  if (!joined.ok) return failed(joined.message)
  const prepared = await prepareWorld(ctx, handles, plans)
  if (!prepared.ok) return failed(prepared.message)
  const demo = await applyDemoRules(ctx.options.demo, booted.server.console, ctx.log.record, ctx.signal)
  if (!demo.ok) return failed(demo.message)
  return measure(ctx, handles, booted.server)
}

async function measure(
  ctx: RunContext,
  handles: Handles,
  server: NonNullable<Handles['server']>,
): Promise<Outcome> {
  handles.startTicks = await fetchGameTicks(server.console)
  handles.team?.start()
  const act = startAct(ctx, handles)
  const stopSpectators = ctx.options.demo?.spectators
    ? startSpectatorWatcher({
        console: server.console,
        clock: ctx.services.clock,
        record: ctx.log.record,
        signal: ctx.signal,
        team: handles.names,
        operators: ctx.options.demo.operators,
      })
    : null
  const stopChat = ctx.options.demo ? mirrorSpeechToChat(ctx.log, server.console) : null
  ctx.say(`measuring ${ctx.loaded.scenario.id}`)
  try {
    return await runPollLoop({
      scenario: ctx.loaded.scenario,
      console: server.console,
      names: handles.names,
      clock: ctx.services.clock,
      record: ctx.log.record,
      tracker: ctx.tracker,
      measurer: ctx.services.measurer,
      requestsDir: path.join(ctx.runDir, RUN_FILES.requests),
      signal: ctx.signal,
      pollMs: ctx.limits.pollMs,
      wallCapMs: ctx.limits.wallCapMs,
      startTicks: handles.startTicks,
      act: act.state,
      deathCause: handles.team?.deathCause,
      capture: () => saveCheckpoint(ctx, handles, null),
    })
  } finally {
    await act.stop()
    await stopSpectators?.()
    stopChat?.()
  }
}

async function closeAgents(ctx: RunContext, handles: Handles): Promise<void> {
  handles.agents.forEach((a) => {
    a.close()
  })
  try {
    await handles.team?.close()
  } catch (err) {
    ctx.log.record('error', { where: 'team.close', message: errorMessage(err) })
  }
}

/** Optional final checkpoint, then agents out, server stopped, world clone deleted unless kept. */
async function teardown(ctx: RunContext, handles: Handles): Promise<void> {
  if (ctx.options.checkpointAtEnd && handles.server) await saveCheckpoint(ctx, handles, null)
  await closeAgents(ctx, handles)
  if (handles.server) {
    const stopped = await handles.server.stop()
    if (stopped.note) ctx.log.record('gm', { text: `server stop: ${stopped.note}` })
  }
  if (!ctx.options.keepServer) {
    assertInside(ctx.runDir, ctx.serverFolder)
    await fs.rm(ctx.serverFolder, { recursive: true, force: true })
  }
}

async function execute(ctx: RunContext): Promise<{ outcome: Outcome; handles: Handles }> {
  const handles = createHandles()
  let outcome: Outcome
  try {
    outcome = await drive(ctx, handles)
  } catch (err) {
    outcome = failed(errorMessage(err))
  }
  try {
    await teardown(ctx, handles)
  } catch (err) {
    ctx.log.record('error', { where: 'teardown', message: errorMessage(err) })
  }
  return { outcome, handles }
}

interface Started {
  readonly ctx: RunContext
  readonly startedAtMs: number
  /** Releases what was registered for this run (event subscription, abort listener). */
  readonly release: () => void
}

async function createContext(
  options: RunOptions,
  services: RunServices,
  loaded: LoadedScenario,
): Promise<Started> {
  const { scenario } = loaded
  const startedAtMs = services.clock.now()
  const runId = makeRunId(scenario.id, startedAtMs, services.randomId(RUN_ID_SUFFIX_LENGTH))
  const runDir = path.join(options.paths.runsDir, runId)
  await fs.mkdir(path.join(runDir, RUN_FILES.requests), { recursive: true })
  const log = createRunLog({ logDir: runDir, clock: services.clock, fileName: RUN_FILES.events })
  log.record('run.start', {
    runId,
    scenario: scenario.id,
    scenarioKind: scenario.kind,
    variant: options.variant ?? 'baseline',
    seed: options.seed ?? null,
    world: options.world ?? scenario.world,
  })
  const tracker = trackRun(log)
  const abort = new AbortController()
  const onAbort = () => {
    abort.abort()
  }
  options.signal?.addEventListener('abort', onAbort, { once: true })
  if (options.signal?.aborted) abort.abort()
  const ctx: RunContext = {
    options,
    services,
    loaded,
    runId,
    runDir,
    serverFolder: serverFolderOf(runDir),
    log,
    tracker,
    signal: abort.signal,
    limits: { ...DEFAULT_LIMITS, ...options.limits },
    say: options.log ?? (() => undefined),
  }
  const release = () => {
    options.signal?.removeEventListener('abort', onAbort)
    tracker.dispose()
  }
  return { ctx, startedAtMs, release }
}

/** Runs the scenario named by `options.scenario`. Resolves with `ok: false` only if no run could begin. */
export async function runScenario(
  options: RunOptions,
  services: RunServices = createDefaultServices(),
): Promise<RunReport> {
  const loaded =
    typeof options.scenario === 'string'
      ? await loadScenario(options.scenario, options.paths.scenariosDir)
      : { ok: true as const, loaded: options.scenario }
  if (!loaded.ok) return loaded
  const { ctx, startedAtMs, release } = await createContext(options, services, loaded.loaded)
  const { outcome, handles } = await execute(ctx)
  const { end } = outcome
  ctx.log.record('run.end', { runId: ctx.runId, status: end.status, reason: end.reason })
  await ctx.log.close() // every event is on disk before result.json says the run is over
  const result = buildResult({
    runId: ctx.runId,
    scenario: ctx.loaded.scenario,
    variant: options.variant ?? 'baseline',
    seed: options.seed ?? null,
    world: handles.world ?? { id: options.world ?? ctx.loaded.scenario.world, seed: null },
    end,
    startedAtMs,
    endedAtMs: services.clock.now(),
    gameMinutes: outcome.gameMinutes,
    milestones: ctx.tracker.milestones(),
    deaths: outcome.deaths,
    assists: ctx.tracker.assists(),
    checkpoint: handles.checkpoint,
  })
  release()
  const resultPath = await writeResult(ctx.runDir, result)
  return {
    ok: true,
    result,
    runDir: ctx.runDir,
    resultPath,
    serverStartMs: handles.server?.startMs ?? null,
  }
}
