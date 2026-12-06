// Demo data: writes six fake run folders and keeps appending events to the running ones, the way the
// scenario runner would, so Mission Control can be tried without a Minecraft server.
import fs from 'node:fs'
import path from 'node:path'
import { RUN_FILES, RunResultSchema, type RunResultInput } from '../../src/contracts/index.js'
import type { Clock } from '../../src/runtime/index.js'
import { PLAN_DEMO_STEPS } from '../plan-view/index.js'
import { GAME_PER_RUN, START_STATE, nextEvents, type FakeSpec, type FakeState } from './fake-events.js'

const BACKFILL_STEPS = 6
const MS_PER_MINUTE = 60_000

const SPECS: readonly FakeSpec[] = [
  {
    id: 'demo-iron-tools-1',
    scenario: 'iron-tools',
    kind: 'milestone',
    variant: 'baseline',
    seed: 1,
    flavor: 'normal',
    endAtStep: 20,
    endStatus: 'passed',
  },
  {
    id: 'demo-nether-portal-2',
    scenario: 'nether-portal',
    kind: 'milestone',
    variant: 'async-deliberation',
    seed: 2,
    flavor: 'deaths',
    endAtStep: 14,
    endStatus: 'failed',
  },
  {
    id: 'demo-wood-stone-3',
    scenario: 'wood-to-stone',
    kind: 'task',
    variant: 'baseline',
    seed: 3,
    flavor: 'stuck',
    endAtStep: null,
    endStatus: 'timeout',
  },
  {
    id: 'demo-nether-portal-4',
    scenario: 'nether-portal',
    kind: 'milestone',
    variant: 'baseline',
    seed: 4,
    flavor: 'deaths',
    endAtStep: null,
    endStatus: 'timeout',
  },
  {
    id: 'demo-diamond-pickaxe-5',
    scenario: 'diamond-pickaxe',
    kind: 'task',
    variant: 'strong-commander',
    seed: 5,
    flavor: 'failing',
    endAtStep: null,
    endStatus: 'timeout',
  },
  {
    id: 'demo-blaze-rods-6',
    scenario: 'blaze-rods',
    kind: 'milestone',
    variant: 'baseline',
    seed: 6,
    flavor: 'normal',
    endAtStep: 30,
    endStatus: 'timeout',
  },
  {
    // The Plan view's scripted story (apps/plan-view/demo-story.ts); it ends after the story is over.
    id: 'demo-plan-story-7',
    scenario: 'plan-view-demo',
    kind: 'milestone',
    variant: 'baseline',
    seed: 7,
    flavor: 'plan',
    endAtStep: PLAN_DEMO_STEPS,
    endStatus: 'timeout',
    backfillSteps: 8,
  },
]

/** Runs that finish during the demo; the first two are already over when it starts. */
const FINISHED_AT_START = 2

export interface FakeRuns {
  readonly runIds: readonly string[]
  /** Appends the next events to every run that has not ended; call it every second or so. */
  step(): void
}

interface Live {
  readonly spec: FakeSpec
  readonly state: FakeState
  readonly ended: boolean
}

export interface FakeRunsOptions {
  readonly runsDir: string
  readonly clock: Clock
  readonly random: () => number
}

function appendEvents(spec: FakeSpec, runsDir: string, lines: readonly object[]): void {
  const file = path.join(runsDir, spec.id, RUN_FILES.events)
  fs.appendFileSync(file, lines.map((l) => `${JSON.stringify(l)}\n`).join(''))
}

function writeResult(spec: FakeSpec, state: FakeState, options: FakeRunsOptions): void {
  const now = options.clock.now()
  const result: RunResultInput = {
    runId: spec.id,
    scenario: spec.scenario,
    kind: spec.kind,
    variant: spec.variant,
    seed: spec.seed,
    status: spec.endStatus,
    reason: spec.endStatus === 'passed' ? 'success predicate' : 'timeout',
    startedAt: new Date(now - state.t).toISOString(),
    endedAt: new Date(now).toISOString(),
    wallMs: state.t,
    gameMinutes: (state.t * GAME_PER_RUN) / MS_PER_MINUTE,
    milestones: [{ id: 'M0', gameMs: 24_000 }],
    deaths: spec.flavor === 'deaths' ? 2 : 0,
    assists: 1,
  }
  const file = path.join(options.runsDir, spec.id, RUN_FILES.result)
  fs.writeFileSync(file, `${JSON.stringify(RunResultSchema.parse(result), null, 2)}\n`)
}

function advance(live: Live, options: FakeRunsOptions): Live {
  if (live.ended) return live
  const { events, state } = nextEvents(live.spec, live.state, options.random)
  appendEvents(live.spec, options.runsDir, events)
  const ended = live.spec.endAtStep !== null && state.step >= live.spec.endAtStep
  if (ended) writeResult(live.spec, state, options)
  return { ...live, state, ended }
}

/** Creates the run folders (running ones with a short history, finished ones complete). */
export function createFakeRuns(options: FakeRunsOptions): FakeRuns {
  fs.mkdirSync(options.runsDir, { recursive: true })
  let runs: readonly Live[] = SPECS.map((spec) => {
    fs.mkdirSync(path.join(options.runsDir, spec.id), { recursive: true })
    fs.writeFileSync(path.join(options.runsDir, spec.id, RUN_FILES.events), '')
    const finishedAt = SPECS.indexOf(spec) < FINISHED_AT_START ? spec.endAtStep : null
    const steps = finishedAt ?? spec.backfillSteps ?? BACKFILL_STEPS
    return Array.from({ length: steps }).reduce<Live>((live) => advance(live, options), {
      spec,
      state: START_STATE,
      ended: false,
    })
  })
  return Object.freeze({
    runIds: SPECS.map((s) => s.id),
    step() {
      runs = runs.map((live) => advance(live, options))
    },
  })
}
