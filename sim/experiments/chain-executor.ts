// The real run executor (E4, task P5-int): one run of one condition is one chain attempt played by a
// stage player (the scenario player on real servers, or any `StagePlayer`). The run succeeds only when the
// whole chain was reached without a Game Master assist; its time, deaths and LLM cost come from the runs
// the stages left behind. Runs are played one after another; ports come from the player's allocator.
import type { RecordEvent } from '../../src/contracts/index.js'
import type { Clock } from '../../src/runtime/index.js'
import { createChainRunner, type ChainConfig, type ChainResult, type StagePlayer } from '../chains/index.js'
import type { Condition } from './conditions.js'
import type { RunExecutor, RunOutcome } from './runner.js'

/** Revisions and LLM cost of the stage runs (read from their run folders by the caller). */
export interface RunCosts {
  readonly revisions: number
  readonly llmCalls: number
  readonly llmTokens: number
}

export interface ChainExecutorDeps {
  readonly chain: ChainConfig
  /** The player for one run; it labels every scenario run with the condition and the run number. */
  readonly playerFor: (condition: Condition, run: number) => StagePlayer
  /** Costs of the runs with these ids; ids the folder does not have are skipped. */
  readonly costsOf: (runIds: readonly string[]) => Promise<RunCosts>
  readonly record: RecordEvent
  readonly clock: Clock
}

export function outcomeOf(result: ChainResult, costs: RunCosts): RunOutcome {
  const ok = result.full
  return {
    ok,
    assisted: result.stages.some((s) => s.assisted),
    gameMs: ok ? result.totalGameMs : 0,
    deaths: result.stages.reduce((sum, s) => sum + s.deaths, 0),
    ...costs,
  }
}

export function createChainExecutor(deps: ChainExecutorDeps): RunExecutor {
  return {
    async play(condition, run): Promise<RunOutcome> {
      const runner = createChainRunner({
        config: deps.chain,
        player: deps.playerFor(condition, run),
        record: deps.record,
        clock: deps.clock,
      })
      const result = await runner.run()
      const runIds = result.stages.flatMap((s) => (s.runId === null ? [] : [s.runId]))
      return outcomeOf(result, await deps.costsOf(runIds))
    },
  }
}
