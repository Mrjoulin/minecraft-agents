// Runs a chain of stages back to back (E3): each stage starts from the end state of the previous
// one, and the chain stops at the first stage that fails. Game Master assists are logged as
// `gm.assist` and excluded from success numbers (docs/dragon/05 §5.5.5); an L3 chain refuses them.
import {
  checkEventPayload,
  type EventData,
  type EventKind,
  type RecordEvent,
} from '../../src/contracts/index.js'
import type { Clock } from '../../src/runtime/index.js'
import type { ChainConfig, ChainResult, Stage, StagePlayResult, StageResult } from './chain.js'

/** What a stage player receives: where it sits in the chain and what happened before it. */
export interface StageHandoff {
  readonly index: number
  readonly previous: readonly StageResult[]
}

export interface StagePlayer {
  /** Plays one stage from the handoff state; the real player restores a P5 checkpoint. */
  play(stage: Stage, handoff: StageHandoff): Promise<StagePlayResult>
}

export interface ChainRunner {
  run(): Promise<ChainResult>
}

export interface ChainRunnerDeps {
  readonly config: ChainConfig
  readonly player: StagePlayer
  readonly record: RecordEvent
  readonly clock: Clock
}

function checked(record: RecordEvent, kind: EventKind, data: EventData): void {
  const verdict = checkEventPayload(kind, data)
  if (!verdict.ok) throw new Error(`chain event payload: ${verdict.error}`)
  record(kind, data)
}

/** An L3 run gets no help: an assisted stage is a failed stage. */
function stageOk(play: StagePlayResult, autonomy: ChainConfig['autonomy']): boolean {
  return play.reached && !(autonomy === 'L3' && play.assisted)
}

function toResult(stage: Stage, play: StagePlayResult, ok: boolean, tookMs: number): StageResult {
  return {
    id: stage.id,
    title: stage.title,
    ok,
    assisted: play.assisted,
    deaths: play.deaths,
    gameMs: play.gameMs,
    tookMs,
    note: play.note,
  }
}

async function playStage(
  deps: ChainRunnerDeps,
  stage: Stage,
  index: number,
  previous: readonly StageResult[],
): Promise<{ result: StageResult; keepGoing: boolean }> {
  const { player, record, clock } = deps
  record('status', { chain: deps.config.id, stage: stage.id, phase: 'start' })
  const startedAt = clock.now()
  const play = await player.play(stage, { index, previous })
  const ok = stageOk(play, deps.config.autonomy)
  if (play.assisted)
    checked(record, 'gm.assist', { text: `stage ${stage.id}: ${play.note}`, milestone: stage.id })
  if (ok) checked(record, 'milestone', { id: stage.id, gameMs: play.gameMs })
  record('status', { chain: deps.config.id, stage: stage.id, phase: 'done', ok })
  return { result: toResult(stage, play, ok, clock.now() - startedAt), keepGoing: ok }
}

export function createChainRunner(deps: ChainRunnerDeps): ChainRunner {
  return {
    async run(): Promise<ChainResult> {
      const stages: StageResult[] = []
      for (const [index, stage] of deps.config.stages.entries()) {
        const { result, keepGoing } = await playStage(deps, stage, index, stages)
        stages.push(result)
        if (!keepGoing) break
      }
      const done = stages.length === deps.config.stages.length
      return {
        chain: deps.config.id,
        autonomy: deps.config.autonomy,
        ok: done && stages.every((s) => s.ok),
        full: done && stages.every((s) => s.ok && !s.assisted),
        stages,
        totalGameMs: stages.reduce((sum, s) => sum + s.gameMs, 0),
      }
    },
  }
}
