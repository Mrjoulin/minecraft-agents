// Plays every condition × run of an ablation batch (E4). The executor plays one full run under
// one condition; until the scenario runner (P5/P6) and SimBody (P8) exist it is the temporary
// Game Master assist executor, so every success rate starts honestly at 0 %.
import type { RecordEvent } from '../../src/contracts/index.js'
import type { Clock } from '../../src/runtime/index.js'
import type { Condition } from './conditions.js'

/** What one run under one condition produced (Game Master measurements, never shown to agents). */
export interface RunOutcome {
  readonly ok: boolean
  /** True when Game Master assists carried the run; never counted as success. */
  readonly assisted: boolean
  /** In-game milliseconds from the start to the dead dragon (0 unless ok). */
  readonly gameMs: number
  readonly deaths: number
  /** Strategy revisions the commander made during the run. */
  readonly revisions: number
  readonly llmCalls: number
  readonly llmTokens: number
}

export interface RunExecutor {
  play(condition: Condition, run: number): Promise<RunOutcome>
}

export interface ExperimentResult {
  readonly condition: Condition
  readonly runs: readonly RunOutcome[]
}

export interface ExperimentRunner {
  run(): Promise<readonly ExperimentResult[]>
}

export interface ExperimentRunnerDeps {
  readonly conditions: readonly Condition[]
  readonly runsPerCondition: number
  readonly executor: RunExecutor
  readonly record: RecordEvent
  readonly clock: Clock
}

/** Ten runs per cell is the minimum for a rate to mean anything (docs/dragon/06 §6.7). */
export const MIN_RUNS_PER_CONDITION = 10

async function playCondition(deps: ExperimentRunnerDeps, condition: Condition): Promise<ExperimentResult> {
  const runs: RunOutcome[] = []
  for (let i = 1; i <= deps.runsPerCondition; i++) {
    deps.record('status', { batch: 'ablations', condition: condition.id, run: i, phase: 'start' })
    const startedAt = deps.clock.now()
    const outcome = await deps.executor.play(condition, i)
    deps.record('status', {
      batch: 'ablations',
      condition: condition.id,
      run: i,
      phase: 'done',
      ok: outcome.ok,
      tookMs: deps.clock.now() - startedAt,
    })
    runs.push(outcome)
  }
  return { condition, runs }
}

export function createExperimentRunner(deps: ExperimentRunnerDeps): ExperimentRunner {
  return {
    async run(): Promise<readonly ExperimentResult[]> {
      const results: ExperimentResult[] = []
      for (const condition of deps.conditions) results.push(await playCondition(deps, condition))
      return results
    },
  }
}
