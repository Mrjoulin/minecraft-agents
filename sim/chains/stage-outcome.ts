// Maps what a scenario run left behind onto what a chain stage reports (E3, P5-int). Pure.
// A stage is reached only when its scenario passed; a run with Game Master assists is flagged as assisted
// and so never counts as a success (docs/dragon/05 §5.5.5).
import type { RunResult } from '../../src/contracts/index.js'
import type { StagePlayResult } from './chain.js'

const MS_PER_MINUTE = 60_000

function describe(result: RunResult): string {
  const base = `${result.scenario} ${result.status}: ${result.reason}`
  return result.assists > 0 ? `${base}; ${result.assists} Game Master assist(s) in the run` : base
}

/** The stage outcome of one finished run. */
export function playResultOf(result: RunResult): StagePlayResult {
  return {
    reached: result.status === 'passed',
    assisted: result.assists > 0,
    deaths: result.deaths,
    gameMs: Math.round(result.gameMinutes * MS_PER_MINUTE),
    note: describe(result),
    runId: result.runId,
    checkpoint: result.checkpoint,
  }
}

/** The stage outcome when no run took place (no scenario, no checkpoint to start from, no ports). */
export function notPlayed(note: string): StagePlayResult {
  return { reached: false, assisted: false, deaths: 0, gameMs: 0, note, runId: null, checkpoint: null }
}
