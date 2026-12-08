// Builder for skill scenarios (docs/dragon/06-simulation-and-testing.md §6.3): no LLM, no plan; the scenario's
// `act` calls a skill by name and the Game Master only reads the outcome. The builder fixes the parts every skill
// scenario shares (the world template, an LLM-free team, explicit difficulty and rules) and the tags that
// suites and reports filter on.
import { defineScenario, type Scenario, type ScenarioPredicate } from '../../src/contracts/index.js'
import { FIXED_WORLD_TAG } from '../runner/index.js'
import { worldRules, type WorldRules } from './setup.js'

/** Quiet world by default: no natural mobs, no day or night changes, so only what the scenario sets up acts. */
export const QUIET_DAY: WorldRules = Object.freeze({ mobs: false, daylightCycle: false, time: 'day' })

export interface SkillScenarioSpec {
  readonly id: string
  /** The phase where a team first needs the skill: `m0` ... `m8`. */
  readonly phase: string
  /** Skills the scenario calls; each becomes a `skill:<name>` tag. */
  readonly skills: readonly string[]
  readonly agents: readonly { readonly name: string; readonly at: string; readonly kit: string | null }[]
  readonly rules?: WorldRules
  readonly fixtures?: readonly string[]
  readonly success: ScenarioPredicate
  /** Defaults to "any death fails the run". */
  readonly fail?: ScenarioPredicate
  readonly timeoutMinutes: number
  /** Suites besides `skills`, such as `smoke` or `nightly`. */
  readonly suites?: readonly string[]
  /**
   * True when the scenario hard-codes coordinates of `local`, so `--worlds` must never move it to another
   * world (the tag `world:fixed`). Scenarios that only name places such as `camp` leave it off.
   */
  readonly fixedWorld?: boolean
}

const anyDeath: ScenarioPredicate = ({ team }) => team.deaths > 0

export function skillScenario(spec: SkillScenarioSpec): Scenario {
  return defineScenario({
    id: spec.id,
    kind: 'skill',
    world: 'local',
    start: { synthetic: { agents: spec.agents.map((a) => ({ ...a })) } },
    team: { commander: null, workers: 0, personas: 'none' },
    setup: [...worldRules(spec.rules ?? QUIET_DAY), ...(spec.fixtures ?? [])],
    tags: [
      `phase:${spec.phase}`,
      ...spec.skills.map((s) => `skill:${s}`),
      'suite:skills',
      ...(spec.suites ?? []).map((s) => `suite:${s}`),
      ...(spec.fixedWorld ? [FIXED_WORLD_TAG] : []),
    ],
    success: spec.success,
    fail: spec.fail ?? anyDeath,
    timeout: { gameMinutes: spec.timeoutMinutes },
    llm: 'stub',
  })
}
