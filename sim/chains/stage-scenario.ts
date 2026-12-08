// Turns the scenario of a stage into the scenario a chained run plays (E3, P5-int): its own timeout is
// the stage budget, and from the second stage on it starts from the previous stage's checkpoint instead
// of a synthetic start. Pure functions; Game Master tooling that never reaches an agent.
import type { Scenario } from '../../src/contracts/index.js'
import type { LoadedScenario } from '../runner/index.js'

/** Setup commands that only set rules of the world; everything else describes a state to place. */
const RULE_COMMANDS: readonly RegExp[] = Object.freeze([/^difficulty /, /^gamemode /, /^gamerule /])

/** What a chained stage keeps of a milestone scenario's setup: the rules, never the placed state. */
export function rulesOnly(setup: readonly string[]): readonly string[] {
  return setup.filter((command) => RULE_COMMANDS.some((rule) => rule.test(command)))
}

export interface StageStart {
  /** Checkpoint to start from; null for the first stage, which keeps the scenario's own start. */
  readonly checkpoint: string | null
  /** The stage budget in in-game minutes, which replaces the scenario's own timeout. */
  readonly timeoutGameMin: number
  /** Game Master commands run after the world rules and before any agent acts (the assisted hand-over). */
  readonly extraSetup?: readonly string[]
}

function startOf(scenario: Scenario, checkpoint: string | null): Scenario['start'] {
  return checkpoint === null ? scenario.start : { checkpoint }
}

/**
 * The scenario for one chained stage. From a checkpoint the world already holds what the team built, so
 * a milestone scenario drops its fixtures (placing a free camp over the real one would be an assist) and
 * keeps its world rules; a skill scenario keeps its whole setup, which is part of what it tests.
 */
export function stageScenario(loaded: LoadedScenario, start: StageStart): LoadedScenario {
  const { scenario } = loaded
  const fromCheckpoint = start.checkpoint !== null
  return {
    ...loaded,
    scenario: {
      ...scenario,
      start: startOf(scenario, start.checkpoint),
      setup: [
        ...(fromCheckpoint && scenario.kind === 'milestone' ? rulesOnly(scenario.setup) : scenario.setup),
        ...(start.extraSetup ?? []),
      ],
      timeout: { gameMinutes: start.timeoutGameMin },
    },
  }
}
