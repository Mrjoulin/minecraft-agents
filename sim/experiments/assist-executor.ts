// The temporary run executor (E4): until the scenario runner (P5/P6) and SimBody (P8) exist, one
// "run" is a chain of Game Master assists, so it never counts as success and every ablation
// success rate stays honestly 0 %. The real executor starts a full team attempt per condition.
import type { RunExecutor, RunOutcome } from './runner.js'

const ASSIST_RUN: RunOutcome = {
  ok: false,
  assisted: true,
  gameMs: 0,
  deaths: 0,
  revisions: 0,
  llmCalls: 0,
  llmTokens: 0,
}

export function createAssistExecutor(): RunExecutor {
  return {
    play(): Promise<RunOutcome> {
      return Promise.resolve(ASSIST_RUN)
    },
  }
}
