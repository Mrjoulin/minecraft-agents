// Where a chained stage starts from (E3). Pure. The first stage keeps its scenario start, or the checkpoint
// `--from-checkpoint` names; a later stage starts from the checkpoint the previous stage saved. A previous
// stage that was not reached (only possible with `--continue-on-fail`) makes the hand-over a Game Master
// assist: the team is moved and equipped for the next stage, or, with no checkpoint to move from, the
// next stage starts from its own scenario start.
import type { StageResult } from './chain.js'

export interface StartChoice {
  /** The checkpoint to start from; null means the scenario's own start. */
  readonly checkpoint: string | null
  /** Why the Game Master has to hand the team over; null for a plain hand-over or a first stage. */
  readonly assistReason: string | null
}

export type StartChoiceResult =
  ({ readonly ok: true } & StartChoice) | { readonly ok: false; readonly message: string }

export interface StartRules {
  /** `--from-checkpoint`: where the first stage of this chain starts. */
  readonly fromCheckpoint: string | null
  /** `--continue-on-fail`: an unreached stage is handed over by assist instead of ending the chain. */
  readonly assistFailed: boolean
}

export function chooseStart(previous: StageResult | undefined, rules: StartRules): StartChoiceResult {
  if (previous === undefined) return { ok: true, checkpoint: rules.fromCheckpoint, assistReason: null }
  if (previous.ok && previous.checkpoint !== null)
    return { ok: true, checkpoint: previous.checkpoint, assistReason: null }
  if (!rules.assistFailed)
    return {
      ok: false,
      message: `stage ${previous.id} left no checkpoint to start from (see run ${previous.runId})`,
    }
  const why = previous.ok ? 'left no checkpoint' : 'was not reached'
  const reason =
    previous.checkpoint === null
      ? `stage ${previous.id} ${why}: starting from the scenario's own start`
      : `stage ${previous.id} ${why}`
  return { ok: true, checkpoint: previous.checkpoint, assistReason: reason }
}
