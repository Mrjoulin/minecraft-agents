// Runs a chain of stages back to back (E3): each stage starts from the end state of the previous
// one, and the chain stops at the first stage that fails
// (unless `continueOnFail` is set, for an assisted demo run). Game Master assists are logged as
// `gm.assist` and excluded from success numbers (docs/dragon/05 §5.5.5); an L3 chain refuses them.
// A player error or a stop() abort records the failed stage instead of losing the whole night.
import {
  checkEventPayload,
  type EventData,
  type EventKind,
  type RecordEvent,
} from '../../src/contracts/index.js'
import { errorMessage, type Clock } from '../../src/runtime/index.js'
import type { ChainConfig, ChainResult, Stage, StagePlayResult, StageResult } from './chain.js'

/** What a stage player receives: where it sits in the chain and what happened before it. */
export interface StageHandoff {
  readonly index: number
  /** True for the last stage of the chain: nothing starts from its end state, so it needs no checkpoint. */
  readonly isLast: boolean
  readonly previous: readonly StageResult[]
}

export interface StagePlayer {
  /** Plays one stage from the handoff state; the real player restores a P5 checkpoint. */
  play(stage: Stage, handoff: StageHandoff, signal?: AbortSignal): Promise<StagePlayResult>
}

export interface ChainRunner {
  run(): Promise<ChainResult>
  /** Aborts the current stage (and every later one); the run resolves with what was achieved. */
  stop(): void
}

export interface ChainRunnerDeps {
  readonly config: ChainConfig
  readonly player: StagePlayer
  readonly record: RecordEvent
  readonly clock: Clock
  /** Go on after a stage that was not reached (the next hand-over is a Game Master assist); refused for L3. */
  readonly continueOnFail?: boolean
  /** One progress line per event (stage start, result, checkpoint); the runner itself prints nothing. */
  readonly say?: (line: string) => void
}

const MS_PER_MINUTE = 60_000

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
    runId: play.runId ?? null,
    checkpoint: play.checkpoint ?? null,
  }
}

async function playStage(
  deps: ChainRunnerDeps,
  args: {
    stage: Stage
    index: number
    isLast: boolean
    previous: readonly StageResult[]
    signal?: AbortSignal
  },
): Promise<{ result: StageResult; keepGoing: boolean }> {
  const { player, record, clock } = deps
  const { stage, index, isLast, previous, signal } = args
  record('status', { chain: deps.config.id, stage: stage.id, phase: 'start' })
  const startedAt = clock.now()
  const play = await player.play(stage, { index, isLast, previous }, signal)
  const ok = stageOk(play, deps.config.autonomy)
  if (play.assisted)
    checked(record, 'gm.assist', { text: `stage ${stage.id}: ${play.note}`, milestone: stage.id })
  // A real reach fires the milestone event; an assisted one must not (E2 reads milestone times).
  if (ok && !play.assisted) checked(record, 'milestone', { id: stage.id, gameMs: play.gameMs })
  record('status', { chain: deps.config.id, stage: stage.id, phase: 'done', ok })
  return { result: toResult(stage, play, ok, clock.now() - startedAt), keepGoing: ok }
}

/** A failed or aborted stage keeps the night reportable: the result records why it stopped. */
function failedStage(stage: Stage, tookMs: number, note: string): StageResult {
  return {
    id: stage.id,
    title: stage.title,
    ok: false,
    assisted: false,
    deaths: 0,
    gameMs: 0,
    tookMs,
    note,
    runId: null,
    checkpoint: null,
  }
}

function progress(deps: ChainRunnerDeps, stage: Stage, index: number, result: StageResult): void {
  const say = deps.say ?? (() => undefined)
  const where = `stage ${stage.id} (${index + 1}/${deps.config.stages.length})`
  const minutes = (result.gameMs / MS_PER_MINUTE).toFixed(1)
  const outcome = result.ok ? 'REACHED' : 'NOT reached'
  say(
    `${where}: ${outcome}${result.assisted ? ' (ASSISTED, no success)' : ''} after ${minutes} game min: ${result.note}`,
  )
  say(
    result.checkpoint === null
      ? `${where}: no checkpoint saved`
      : `${where}: checkpoint saved: ${result.checkpoint}`,
  )
}

export function createChainRunner(deps: ChainRunnerDeps): ChainRunner {
  if (deps.continueOnFail && deps.config.autonomy === 'L3')
    throw new Error('continue-on-fail is refused for L3 chains: a Game Master assist is a failed stage there')
  const controller = new AbortController()
  return {
    stop(): void {
      controller.abort()
    },
    async run(): Promise<ChainResult> {
      const stages: StageResult[] = []
      for (const [index, stage] of deps.config.stages.entries()) {
        const startedAt = deps.clock.now()
        deps.say?.(
          `stage ${stage.id} (${index + 1}/${deps.config.stages.length}) ${stage.title}: start, budget ${stage.timeoutGameMin} game min`,
        )
        let result: StageResult
        try {
          ;({ result } = await playStage(deps, {
            stage,
            index,
            isLast: index === deps.config.stages.length - 1,
            previous: Object.freeze([...stages]),
            signal: controller.signal,
          }))
        } catch (err) {
          deps.record('error', { chain: deps.config.id, stage: stage.id, message: errorMessage(err) })
          result = failedStage(stage, deps.clock.now() - startedAt, errorMessage(err))
        }
        stages.push(result)
        progress(deps, stage, index, result)
        if (controller.signal.aborted || (!result.ok && !deps.continueOnFail)) break
      }
      return {
        chain: deps.config.id,
        autonomy: deps.config.autonomy,
        ok: stages.every((s) => s.ok),
        full: stages.every((s) => s.ok && !s.assisted),
        stages,
        totalGameMs: stages.reduce((sum, s) => sum + s.gameMs, 0),
      }
    },
  }
}
