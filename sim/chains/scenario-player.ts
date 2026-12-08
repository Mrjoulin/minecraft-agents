// The real stage player (E3, task P5-int): plays one stage of a chain with `runScenario`. The first stage
// starts where its scenario starts; every later stage starts from the checkpoint the previous stage saved
// at its end, so the world and what the agents carry go on from stage to stage. A run with a Game Master
// assist is never a success. Ports and server watching come from the orchestrator (P6) pieces.
import type { LlmMode } from '../../src/contracts/index.js'
import {
  isInfrastructureFailure,
  shouldRetry,
  type PortAllocator,
  type RunPaths,
  type RunReport,
  type RunScenarioFn,
  type LoadedScenario,
  type RunServices,
  type ScenarioLoad,
  type ServerSpec,
  type ServerTracker,
} from '../runner/index.js'
import { STAGE_SCENARIOS, type Stage, type StagePlayResult } from './chain.js'
import type { StageHandoff, StagePlayer } from './runner.js'
import { notPlayed, playResultOf } from './stage-outcome.js'
import { stageScenario } from './stage-scenario.js'

export interface ScenarioPlayerDeps {
  readonly runScenario: RunScenarioFn
  /** Loads a scenario by id from the scenarios folder. */
  readonly loadScenario: (id: string) => Promise<ScenarioLoad>
  readonly services: RunServices
  readonly paths: RunPaths
  readonly mcVersion: string
  readonly server?: ServerSpec
  readonly ports: PortAllocator
  /** Samples server memory and kills a server that outlived its run; optional. */
  readonly tracker?: ServerTracker
  /** LLM mode of team runs (stub, replay, record, live); absent keeps each scenario's own. */
  readonly llm?: LlmMode
  /** Label stored in every run's result, e.g. the ablation condition. */
  readonly variant?: string
  readonly seed?: number | null
  /** Extra attempts when the server could not be brought up (never when the scenario itself failed). */
  readonly retries?: number
  readonly log?: (line: string) => void
}

const DEFAULT_RETRIES = 1
const NO_PORTS = 'no free game and RCON ports left'

function scenarioIdOf(stage: Stage): string {
  return stage.scenario ?? STAGE_SCENARIOS[stage.id]
}

/** The checkpoint this stage starts from: none for the first stage, else the previous stage's, or a reason. */
function startingCheckpoint(handoff: StageHandoff): { checkpoint: string | null } | { missing: string } {
  const previous = handoff.previous.at(-1)
  if (previous === undefined) return { checkpoint: null }
  if (previous.checkpoint === null)
    return { missing: `stage ${previous.id} left no checkpoint to start from (see run ${previous.runId})` }
  return { checkpoint: previous.checkpoint }
}

type Attempt = { report: RunReport; infrastructure: boolean } | { noPorts: true }

/** One run of the stage scenario on a free pair of ports; the ports go back even when the run throws. */
async function attempt(
  deps: ScenarioPlayerDeps,
  scenario: LoadedScenario,
  saveCheckpoint: boolean,
  signal: AbortSignal | undefined,
): Promise<Attempt> {
  const ports = await deps.ports.acquire()
  if (!ports) return { noPorts: true }
  const watch = deps.tracker?.watch(deps.services)
  let infrastructure = false
  try {
    const report = await deps.runScenario(
      {
        scenario,
        variant: deps.variant,
        seed: deps.seed,
        ports,
        paths: deps.paths,
        mcVersion: deps.mcVersion,
        server: deps.server,
        ...(deps.llm ? { llm: deps.llm } : {}),
        checkpointAtEnd: saveCheckpoint,
        signal,
        log: deps.log,
      },
      watch?.services ?? deps.services,
    )
    infrastructure = report.ok && isInfrastructureFailure(report.result)
    return { report, infrastructure }
  } finally {
    await watch?.finish()
    deps.ports.release(ports, { quarantine: infrastructure })
  }
}

export function createScenarioPlayer(deps: ScenarioPlayerDeps): StagePlayer {
  const say = deps.log ?? (() => undefined)
  const retries = deps.retries ?? DEFAULT_RETRIES

  return {
    async play(stage, handoff, signal): Promise<StagePlayResult> {
      const start = startingCheckpoint(handoff)
      if ('missing' in start) return notPlayed(start.missing)
      const loaded = await deps.loadScenario(scenarioIdOf(stage))
      if (!loaded.ok) return notPlayed(loaded.message)
      const scenario = stageScenario(loaded.loaded, {
        checkpoint: start.checkpoint,
        timeoutGameMin: stage.timeoutGameMin,
      })
      say(`stage ${stage.id}: ${scenarioIdOf(stage)} from ${start.checkpoint ?? 'the scenario start'}`)
      for (let made = 1; ; made += 1) {
        const ended = await attempt(deps, scenario, !handoff.isLast, signal)
        if ('noPorts' in ended) return notPlayed(NO_PORTS)
        if (!ended.report.ok) return notPlayed(ended.report.message)
        if (!shouldRetry(ended.infrastructure, made, retries, signal?.aborted ?? false))
          return playResultOf(ended.report.result)
        say(`stage ${stage.id}: server start-up failed (${ended.report.result.reason}), retrying`)
      }
    },
  }
}
