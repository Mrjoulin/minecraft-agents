// The temporary stage player (E3): until the scenario runner (P5) and the skills exist, every
// stage is put into its end state by an explicit Game Master assist, which the chain logs as
// `gm.assist` and excludes from success numbers (docs/dragon/05 §5.5.5). The checkpoint-based
// player from E1 replaces it here.
import type { StagePlayer } from './runner.js'
import type { StagePlayResult } from './chain.js'

const ASSIST_NOTE = 'not under test yet: Game Master assist'

export function createAssistPlayer(): StagePlayer {
  return {
    play(): Promise<StagePlayResult> {
      return Promise.resolve({ reached: true, assisted: true, deaths: 0, gameMs: 0, note: ASSIST_NOTE })
    },
  }
}
