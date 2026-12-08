// The real stage player (E3, task P5-int): plays one stage of a chain with `runScenario`. The first stage
// starts where its scenario starts; every later stage starts from the checkpoint the previous stage saved
// at its end, so the world and what the agents carry go on from stage to stage. A run with a Game Master
// assist is never a success. Ports and server watching come from the orchestrator (P6) pieces.
import type { LlmMode } from '../../src/contracts/index.js'
import {
  isInfrastructureFailure,
  loadWorldManifest,
  shouldRetry,
  type PortAllocator,
  type RunPaths,
  type RunReport,
  type RunScenarioFn,
  type LoadedScenario,
  type RunServices,
  type ScenarioLoad,
  type ServerSpec,
  type DemoSettings,
  type ServerTracker,
} from '../runner/index.js'
import { STAGE_SCENARIOS, type Stage, type StagePlayResult } from './chain.js'
import { assistedHandover } from './handover.js'
import type { StagePlayer } from './runner.js'
import { notPlayed, playResultOf } from './stage-outcome.js'
import { stageScenario } from './stage-scenario.js'
import { chooseStart, type StartChoice } from './stage-start.js'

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
  /** World template every stage starts in (`--world`); absent keeps each scenario's own. */
  readonly world?: string | null
  /** Assisted demo settings handed to every stage's run (`--demo`). */
  readonly demo?: DemoSettings
  /** `--from-checkpoint`: the first stage starts from this checkpoint instead of its scenario start. */
  readonly fromCheckpoint?: string | null
  /** `--continue-on-fail`: a stage that was not reached is followed by an assisted hand-over, not a stop. */
  readonly continueOnFail?: boolean
  /** Save a checkpoint at the end of the last stage too (every stage then leaves one to restart from). */
  readonly checkpointLast?: boolean
  /** Extra attempts when the server could not be brought up (never when the scenario itself failed). */
  readonly retries?: number
  readonly log?: (line: string) => void
}

const DEFAULT_RETRIES = 1
const NO_PORTS = 'no free game and RCON ports left'

function scenarioIdOf(stage: Stage): string {
  return stage.scenario ?? STAGE_SCENARIOS[stage.id]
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
        ...(deps.world ? { world: deps.world } : {}),
        ...(deps.demo ? { demo: deps.demo } : {}),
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

type Prepared = { ok: true; scenario: LoadedScenario; assist: string | null } | { ok: false; message: string }

/** The scenario this stage plays and, for an assisted hand-over, the description of the assist. */
async function prepareStage(
  deps: ScenarioPlayerDeps,
  loaded: LoadedScenario,
  stage: Stage,
  start: StartChoice,
): Promise<Prepared> {
  const budget = { checkpoint: start.checkpoint, timeoutGameMin: stage.timeoutGameMin }
  if (start.assistReason === null) return { ok: true, scenario: stageScenario(loaded, budget), assist: null }
  if (start.checkpoint === null)
    return { ok: true, scenario: stageScenario(loaded, budget), assist: start.assistReason }
  const worldId = deps.world ?? loaded.scenario.world
  const manifest = await loadWorldManifest(deps.paths.worldsDir, worldId)
  if (!manifest.ok) return manifest
  const handed = assistedHandover(loaded.scenario, manifest.manifest)
  if (!handed.ok) return handed
  const { commands, summary } = handed.handover
  return {
    ok: true,
    scenario: stageScenario(loaded, { ...budget, extraSetup: commands }),
    assist: `${start.assistReason}; ${summary}`,
  }
}

/** The stage outcome, flagged as assisted when the Game Master handed the team over. */
function withAssist(play: StagePlayResult, assist: string | null): StagePlayResult {
  return assist === null
    ? play
    : { ...play, assisted: true, note: `assisted hand-over (${assist}); ${play.note}` }
}

export function createScenarioPlayer(deps: ScenarioPlayerDeps): StagePlayer {
  const say = deps.log ?? (() => undefined)
  const retries = deps.retries ?? DEFAULT_RETRIES
  const rules = { fromCheckpoint: deps.fromCheckpoint ?? null, assistFailed: deps.continueOnFail === true }

  return {
    async play(stage, handoff, signal): Promise<StagePlayResult> {
      const start = chooseStart(handoff.previous.at(-1), rules)
      if (!start.ok) return notPlayed(start.message)
      const loaded = await deps.loadScenario(scenarioIdOf(stage))
      if (!loaded.ok) return notPlayed(loaded.message)
      const prepared = await prepareStage(deps, loaded.loaded, stage, start)
      if (!prepared.ok) return notPlayed(prepared.message)
      const from = start.checkpoint ?? 'the scenario start'
      say(
        `stage ${stage.id}: ${scenarioIdOf(stage)} from ${from}, budget ${stage.timeoutGameMin} game min, ` +
          (prepared.assist === null ? 'not assisted' : `ASSISTED hand-over (${prepared.assist})`),
      )
      const save = !handoff.isLast || deps.checkpointLast === true
      for (let made = 1; ; made += 1) {
        const ended = await attempt(deps, prepared.scenario, save, signal)
        if ('noPorts' in ended) return notPlayed(NO_PORTS)
        if (!ended.report.ok) return notPlayed(ended.report.message)
        if (!shouldRetry(ended.infrastructure, made, retries, signal?.aborted ?? false))
          return withAssist(playResultOf(ended.report.result), prepared.assist)
        say(`stage ${stage.id}: server start-up failed (${ended.report.result.reason}), retrying`)
      }
    },
  }
}
