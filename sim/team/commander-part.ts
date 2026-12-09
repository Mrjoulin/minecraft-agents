// The commander of a team run. Milestone scenarios get the commander mind (A4) with its belief tracker
// (A6) and the mission bus (A2); task scenarios get a scripted commander that hands its one mission over
// in person (docs/dragon/06-simulation-and-testing.md §6.3).
import {
  createPlanningCommander,
  type BeliefTracker,
  type PlanningCommander,
} from '../../src/agents/index.js'
import type { BotBody } from '../../src/body/index.js'
import type { Belief, Camp, Persona, RecordEvent, Scenario, SpeechBus } from '../../src/contracts/index.js'
import type { MissionBus } from '../../src/coordination/index.js'
import { createFacts } from '../../src/knowledge/index.js'
import type { LlmClient } from '../../src/llm/index.js'
import { offset, type Clock, type Position } from '../../src/runtime/index.js'
import { briefingLines } from './briefings.js'
import type { TeamSetupOverrides } from '../variants.js'
import { personaTruthLines } from './variant-setup.js'
import { createWorkerSenses, inventoryOf } from './worker-senses.js'

/** Wall-clock allowance per game minute of the scenario's timeout, for the commander's own loop. */
const WALL_MS_PER_GAME_MINUTE = 120_000

export interface CommanderPart {
  start(): void
  stop(): void
  /** The commander's final beliefs about the workers, for the reveal; empty for a scripted commander. */
  beliefs(): Readonly<Record<string, Belief>>
}

export interface CommanderDeps {
  readonly name: string
  readonly scenario: Scenario
  readonly workers: readonly string[]
  readonly handle: BotBody | null
  readonly speech: SpeechBus
  readonly missions: MissionBus
  readonly llm: LlmClient
  readonly record: RecordEvent
  readonly clock: Clock
  readonly mcVersion: string
  readonly tracker: BeliefTracker
  /** Overrides of the commander's own loop limits (E4 `revisionLimits` axis); absent keys stay default. */
  readonly limits?: Partial<{
    readonly minRevisionMs: number
    readonly stallMs: number
  }>
  /** Set by the `personas: 'oracle'` variant: the workers' hidden traits and motives as given facts. */
  readonly personaTruth?: ReadonlyMap<string, Persona | null>
  /** Set by a `commanderBriefing` variant (#172): route knowledge handed as given facts. */
  readonly commanderBriefing?: TeamSetupOverrides['commanderBriefing']
  /** How the team works (A7); `autonomous` makes the commander give orders as intent. */
  readonly teamMode: NonNullable<TeamSetupOverrides['teamMode']>
}

/** A camp around where the commander stands: the chest and table where the M0 fixtures put them. */
export function campAt(p: Position): Camp {
  return { pad: p, chest: offset(p, 2, 0, -2), fire: p, hut: p, table: offset(p, 2, 0, 0) }
}

/** The commander's own senses: the same look around a worker gets, plus what it carries (A7). */
function commanderSenses(handle: BotBody) {
  const senses = createWorkerSenses(handle)
  return () => ({ snapshot: senses.snapshot(), inventory: inventoryOf(handle) })
}

function planningCommander(deps: CommanderDeps, handle: BotBody): CommanderPart {
  let commander: PlanningCommander | null = null
  return {
    start() {
      const here = handle.body.position()
      if (!here) {
        deps.record('error', { agent: deps.name, where: 'team', message: 'commander has no position' })
        return
      }
      commander = createPlanningCommander({
        goal: deps.scenario.goal,
        team: deps.workers,
        body: handle.body,
        bus: deps.speech,
        camp: campAt(here),
        facts: createFacts(deps.mcVersion),
        llm: deps.llm,
        record: deps.record,
        clock: deps.clock,
        limits: deps.limits,
        evidence: () => [
          ...briefingLines(deps.commanderBriefing),
          ...(deps.personaTruth ? personaTruthLines(deps.personaTruth) : []),
          ...deps.tracker.evidenceLines(deps.clock.now()),
        ],
        missions: deps.missions,
        senses: commanderSenses(handle),
        style: deps.teamMode === 'autonomous' ? 'intent' : 'classic',
      })
      const durationMs = deps.scenario.timeout.gameMinutes * WALL_MS_PER_GAME_MINUTE
      commander.run(durationMs).catch((err: unknown) => {
        deps.record('error', { agent: deps.name, where: 'commander', message: String(err) })
      })
    },
    stop: () => commander?.stop(),
    beliefs: () => commander?.beliefs() ?? {},
  }
}

function scriptedCommander(deps: CommanderDeps): CommanderPart {
  const packet = deps.scenario.assign
  return {
    start() {
      if (!packet) return
      const sent = deps.missions.sendMission(deps.name, packet.task.owner, packet)
      if (!sent.ok) deps.record('error', { agent: deps.name, where: 'team', message: sent.error })
    },
    stop: () => undefined,
    beliefs: () => ({}),
  }
}

export function createCommanderPart(deps: CommanderDeps): CommanderPart {
  if (deps.scenario.kind === 'milestone' && deps.handle) return planningCommander(deps, deps.handle)
  return scriptedCommander(deps)
}
