// Builder for the milestone scenarios (docs/dragon/06-simulation-and-testing.md §6.3): a team with the usual
// goal starts where one phase of the game begins. The builder fixes everything that must be the same in all of
// them (the goal, a full team, Normal difficulty) so each file only says where the start is and what is measured.
import {
  defineScenario,
  DRAGON_GOAL,
  type Scenario,
  type ScenarioPredicate,
} from '../../src/contracts/index.js'
import { NATURAL_WORLD, syntheticTeam, worldRules, type WorldRules } from './setup.js'

const WORKERS = 3
/** A death is a respawn, not the end of a run: deaths are a metric, and the run fails only past this budget. */
export const DEATHS_THAT_FAIL = 10

export interface MilestoneScenarioSpec {
  readonly id: string
  /** `m0` ... `m8`: the phase the team starts in. */
  readonly phase: string
  readonly place: string
  readonly kit: string | null
  /** The world manifest id (sim/worlds/<id>.json); `local` when omitted. */
  readonly world?: string
  /** Setup commands that describe the state the phase starts in (placed blocks, never advice). */
  readonly fixtures?: readonly string[]
  readonly rules?: WorldRules
  /** Game Master milestone ids to record. */
  readonly measure: readonly string[]
  readonly success: ScenarioPredicate
  readonly timeoutMinutes: number
  readonly suites?: readonly string[]
}

/** The scenario for one phase start. Agents are told `DRAGON_GOAL` and nothing else. */
export function milestoneScenario(spec: MilestoneScenarioSpec): Scenario {
  return defineScenario({
    id: spec.id,
    kind: 'milestone',
    world: spec.world ?? 'local',
    start: syntheticTeam(spec.place, spec.kit, WORKERS + 1),
    goal: DRAGON_GOAL,
    team: { commander: 'Commander', workers: WORKERS, personas: 'random' },
    setup: [...worldRules(spec.rules ?? NATURAL_WORLD), ...(spec.fixtures ?? [])],
    measure: [...spec.measure],
    tags: [`phase:${spec.phase}`, 'suite:milestones', 'suite:nightly', ...(spec.suites ?? [])],
    success: spec.success,
    fail: ({ team }) => team.deaths >= DEATHS_THAT_FAIL,
    timeout: { gameMinutes: spec.timeoutMinutes },
    llm: 'live',
  })
}
