// The scenario runner's team launcher (task #118): connects a commander and its workers, wires lane 4
// together (persona hooks, memory, worker minds, mission bus, the commander's beliefs) and hands the
// runner a session to start and close. The Game Master side keeps the personas and writes the reveal.
import { createBeliefTracker, type BeliefTracker } from '../../src/agents/index.js'
import { createBotBody, type BotBody } from '../../src/body/index.js'
import type { HearingRadii, Persona, RecordEvent, SpeechMessage } from '../../src/contracts/index.js'
import { createMissionBus, createSpeechBus, type MissionBus } from '../../src/coordination/index.js'
import { revealTruth } from '../../src/gm/index.js'
import { createLlmClient, type LlmSettings, type StubPolicy } from '../../src/llm/index.js'
import { createSkillHooks } from '../../src/personas/index.js'
import { errorMessage, withTimeout } from '../../src/runtime/index.js'
import type { TeamLauncher, TeamLaunchContext, TeamSession } from '../runner/index.js'
import { overridesOf, type TeamSetupOverrides } from '../variants.js'
import { createCommanderPart, type CommanderPart } from './commander-part.js'
import { createDeathLedger, type DeathLedger } from './death-ledger.js'
import { perceivingRecord } from './perception.js'
import { pickPersonas } from './personas.js'
import { commanderModelOf, commanderModelSettings, revisionLimitsOf } from './variant-setup.js'
import { createWorkerUnit, type WorkerUnit, type WorkerUnitDeps } from './worker-unit.js'

const JOIN_TIMEOUT_MS = 30_000
const CLOSE_TIMEOUT_MS = 20_000

export interface TeamLauncherOptions {
  readonly hearing: HearingRadii
  readonly orderRadius: number
  readonly sightRadius: number
  readonly llm: LlmSettings
  /** Scripted replies when a scenario runs with `llm: 'stub'`. */
  readonly stub?: StubPolicy
  readonly random?: () => number
}

type Launched = Awaited<ReturnType<TeamLauncher['launch']>>

/** Connects one team member; `member` is who it is and where its death causes go. */
function connect(
  ctx: TeamLaunchContext,
  record: RecordEvent,
  who: {
    readonly name: string
    readonly persona: Persona | null
    readonly sightBlocks: number
    readonly deaths: DeathLedger
  },
): BotBody {
  const { name, persona, sightBlocks, deaths } = who
  return createBotBody(name, {
    server: ctx.server,
    sightBlocks,
    record,
    clock: ctx.clock,
    // Every member of a team gets the same body reflexes: flee or fight mobs, eat (issue #126).
    reflexes: true,
    onDeath: (cause) => {
      deaths.note(name, cause)
    },
    hooks: persona
      ? ({ body, entityName, isAreaLit }) =>
          createSkillHooks(persona, { isDark: () => body.isDark(), isAreaLit, entityName })
      : undefined,
  })
}

/** Joins every bot; on failure the ones that did join are sent home again. */
async function joinAll(handles: readonly BotBody[]): Promise<string | null> {
  try {
    await Promise.all(handles.map((h) => withTimeout(h.ready, JOIN_TIMEOUT_MS, `${h.body.name} joining`)))
    return null
  } catch (err) {
    for (const h of handles) h.bot.quit()
    return errorMessage(err)
  }
}

interface Team {
  readonly commander: CommanderPart
  readonly units: readonly WorkerUnit[]
  readonly handles: readonly BotBody[]
  readonly personas: ReadonlyMap<string, Persona | null>
  readonly record: RecordEvent
  readonly deaths: DeathLedger
}

function sessionOf(team: Team): TeamSession {
  const abort = new AbortController()
  let runs: Promise<unknown>[] = []
  return {
    names: team.handles.map((h) => h.body.name),
    deathCause: (agent) => team.deaths.take(agent),
    start() {
      runs = team.units.map((u) => u.runtime.run(abort.signal))
      team.commander.start()
    },
    async close() {
      abort.abort()
      team.commander.stop()
      await withTimeout(Promise.allSettled(runs), CLOSE_TIMEOUT_MS, 'workers stopping').catch(() => undefined)
      const roster = [...team.personas.values()].filter((p): p is Persona => p !== null)
      if (roster.length > 0) revealTruth(team.record, roster, team.commander.beliefs())
      for (const unit of team.units) unit.close()
      for (const h of team.handles) h.bot.quit()
    },
  }
}

function buses(o: TeamLauncherOptions, ctx: TeamLaunchContext, handles: ReadonlyMap<string, BotBody>) {
  const speech = createSpeechBus({
    radii: o.hearing,
    orderRadius: o.orderRadius,
    clock: ctx.clock,
    onMessage: (m: SpeechMessage) => {
      ctx.record('speech', { agent: m.speaker, text: m.text, to: m.to, heardBy: m.heardBy, volume: m.volume })
    },
  })
  const missions: MissionBus = createMissionBus({
    speech,
    record: ctx.record,
    clock: ctx.clock,
    positions: (name) => handles.get(name)?.body.position(),
  })
  return { speech, missions }
}

interface Joined {
  readonly commanderName: string | null
  readonly commanderHandle: BotBody | null
  readonly workerHandles: readonly BotBody[]
  readonly personas: ReadonlyMap<string, Persona | null>
  readonly tracker: BeliefTracker
  readonly record: RecordEvent
  readonly deaths: DeathLedger
}

/** Connects the commander first (its sight feeds the tracker through `record`), then the workers. */
async function joinTeam(
  o: TeamLauncherOptions,
  ctx: TeamLaunchContext,
  overrides: TeamSetupOverrides,
): Promise<Joined | string> {
  const commanderName = ctx.scenario.team.commander
  const workers = ctx.names.filter((n) => n !== commanderName)
  // `personas: 'none'` removes every persona; otherwise the scenario's own mode stands (the oracle
  // variant changes what the commander is told, not which personas exist).
  const mode = overrides.personas === 'none' ? ('none' as const) : ctx.scenario.team.personas
  const personas = pickPersonas(mode, workers, o.random ?? Math.random)
  const tracker = createBeliefTracker()
  const deaths = createDeathLedger()
  const commanderHandle =
    commanderName && ctx.names.includes(commanderName)
      ? connect(ctx, ctx.record, { name: commanderName, persona: null, sightBlocks: o.sightRadius, deaths })
      : null
  const record =
    commanderHandle && commanderName
      ? perceivingRecord(ctx.record, {
          commander: commanderName,
          body: commanderHandle.body,
          sightRadius: o.sightRadius,
          tracker,
        })
      : ctx.record
  const workerHandles = workers.map((name) =>
    connect(ctx, record, { name, persona: personas.get(name) ?? null, sightBlocks: o.sightRadius, deaths }),
  )
  const failed = await joinAll([...(commanderHandle ? [commanderHandle] : []), ...workerHandles])
  if (failed) return `the team could not join: ${failed}`
  return { commanderName, commanderHandle, workerHandles, personas, tracker, record, deaths }
}

/** One `team.setup` line per launch: what the run's variant actually changed, for later analysis. */
function recordSetup(
  record: RecordEvent,
  ctx: TeamLaunchContext,
  setup: {
    readonly name: string
    readonly workers: readonly string[]
    readonly overrides: TeamSetupOverrides
    readonly factTools: boolean
    readonly commanderModel: string
  },
): void {
  record('team.setup', {
    variant: ctx.variant ?? 'baseline',
    overrides: setup.overrides,
    commander: setup.name,
    workers: setup.workers,
    factTools: setup.factTools,
    commanderModel: setup.commanderModel,
    revisionLimits: setup.overrides.revisionLimits ?? 'default',
    teamMode: setup.overrides.teamMode ?? 'classic',
  })
}

/** One unit per worker, each with its own persona and memory over the shared buses and client. */
function unitsOf(
  shared: Omit<WorkerUnitDeps, 'name' | 'persona' | 'handle'>,
  workerHandles: readonly BotBody[],
  personas: ReadonlyMap<string, Persona | null>,
): readonly WorkerUnit[] {
  return workerHandles.map((handle) =>
    createWorkerUnit({
      ...shared,
      name: handle.body.name,
      persona: personas.get(handle.body.name) ?? null,
      handle,
    }),
  )
}

async function launchTeam(o: TeamLauncherOptions, ctx: TeamLaunchContext): Promise<Launched> {
  const overrides = overridesOf(ctx.variant)
  const joined = await joinTeam(o, ctx, overrides)
  if (typeof joined === 'string') return { ok: false, reason: joined }
  const { commanderName, commanderHandle, workerHandles, personas, tracker, record, deaths } = joined
  const { scenario, clock } = ctx
  const all = [...(commanderHandle ? [commanderHandle] : []), ...workerHandles]
  const { speech, missions } = buses(o, ctx, new Map(all.map((h) => [h.body.name, h])))
  const name = commanderName ?? 'Commander'
  const llmSettings = commanderModelSettings(
    { ...o.llm, mode: scenario.llm, cassette: ctx.cassette },
    name,
    overrides.commanderModel,
  )
  const llm = createLlmClient({ settings: llmSettings, record, clock, stub: o.stub })
  const factTools = overrides.factTools ?? true
  const teamMode = overrides.teamMode ?? 'classic'
  const mcVersion = ctx.server.version
  const units = unitsOf(
    { llm, speech, missions, record, clock, mcVersion, factTools, teamMode, goal: scenario.goal },
    workerHandles,
    personas,
  )
  for (const h of all) {
    const unit = units.find((u) => u.name === h.body.name)
    speech.register(h.body.name, { getPos: () => h.body.position(), onHear: (m) => unit?.hear(m) })
  }
  if (!commanderHandle) {
    speech.register(name, { getPos: () => workerHandles[0]?.body.position(), onHear: () => undefined })
  }
  const workers = workerHandles.map((h) => h.body.name)
  const commander = createCommanderPart({
    ...{ name, scenario, workers, handle: commanderHandle, speech, missions, llm, record, clock },
    mcVersion,
    tracker,
    limits: revisionLimitsOf(overrides.revisionLimits),
    personaTruth: overrides.personas === 'oracle' ? personas : undefined,
    commanderBriefing: overrides.commanderBriefing,
    teamMode,
  })
  recordSetup(record, ctx, {
    name,
    workers,
    overrides,
    factTools,
    commanderModel: commanderModelOf(llmSettings, name),
  })
  return { ok: true, session: sessionOf({ commander, units, handles: all, personas, record, deaths }) }
}

export function createTeamLauncher(options: TeamLauncherOptions): TeamLauncher {
  return Object.freeze({ launch: (ctx: TeamLaunchContext) => launchTeam(options, ctx) })
}
