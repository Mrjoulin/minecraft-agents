// Plausible events for the demo runs (`npm run mission-control -- --demo`), so Mission Control can be tried
// without a Minecraft server. Pure: the same spec, state and random numbers give the same events.
import type { EventKind, RunEvent, RunStatus } from '../../src/contracts/index.js'
import { planDemoDrafts } from '../plan-view/index.js'

const STEP_RUN_MS = 4000
export const GAME_PER_RUN = 4
const WORKERS = ['Bram', 'Lina', 'Odo'] as const
const SKILLS = ['collect_wood', 'mine_block', 'craft_item', 'goto_place', 'smelt_items'] as const
const LINES = [
  'On my way.',
  'Found iron near the ridge.',
  'Chest is almost full.',
  'Anyone have a pickaxe?',
  'Night is coming.',
]
const MILESTONE_IDS = ['M0', 'M1', 'M2', 'M3', 'M4']
const MILESTONE_EVERY_STEPS = 6
const LLM_TOKENS = 600
const FAIL_STREAK_FROM_STEP = 5

/** `plan` runs follow the scripted plan story of the Plan view instead of random plan events. */
type Flavor = 'normal' | 'stuck' | 'deaths' | 'failing' | 'plan'

export interface FakeSpec {
  readonly id: string
  readonly scenario: string
  readonly kind: 'milestone' | 'task' | 'skill'
  readonly variant: string
  readonly seed: number
  readonly flavor: Flavor
  /** Step after which the run ends; null keeps it running for the whole demo. */
  readonly endAtStep: number | null
  readonly endStatus: RunStatus
  /** Steps already written when the demo starts (a running run); the default is a short history. */
  readonly backfillSteps?: number
}

export interface FakeState {
  readonly step: number
  readonly t: number
}

export const START_STATE: FakeState = Object.freeze({ step: 0, t: 0 })

type Random = () => number
type Draft = readonly [EventKind, Readonly<Record<string, unknown>>]

// The index is always inside the non-empty list, so the element exists.
const pick = <T>(items: readonly T[], random: Random): T => items[Math.floor(random() * items.length)] as T
const doneWhen = (item: string) => ({ op: 'has', who: 'team', item, count: 1 })

function startEvents(spec: FakeSpec): readonly Draft[] {
  const strategy = {
    version: 1,
    goal: `Finish ${spec.scenario}`,
    approach: 'Split the team: two gather, one crafts, commander scouts and checks the chest.',
    milestones: [{ id: 'm1', text: 'first tools', doneWhen: doneWhen('stone_pickaxe'), status: 'active' }],
    assumptions: [],
    risks: [],
    revision: null,
  }
  return [
    [
      'run.start',
      {
        runId: spec.id,
        scenario: spec.scenario,
        scenarioKind: spec.kind,
        variant: spec.variant,
        seed: spec.seed,
      },
    ],
    ...(spec.flavor === 'plan' ? [] : ([['plan.strategy', { agent: 'Commander', strategy }]] as const)),
  ]
}

function workerDrafts(spec: FakeSpec, agent: string, state: FakeState, random: Random): readonly Draft[] {
  const skill = pick(SKILLS, random)
  const failing = spec.flavor === 'failing' && agent === 'Lina' && state.step >= FAIL_STREAK_FROM_STEP
  const stuck = spec.flavor === 'stuck' && agent === 'Bram' && state.step >= FAIL_STREAK_FROM_STEP
  if (stuck)
    return state.step === FAIL_STREAK_FROM_STEP
      ? [['agent.stuck', { agent, ms: 90_000, skill: 'goto_place' }]]
      : []
  const ok = !failing && random() > 0.15
  const took = 800 + Math.floor(random() * 4000)
  const used = failing ? 'mine_block' : skill
  const drafts: Draft[] = [
    ['skill.start', { agent, skill: used, args: {} }],
    ['skill.end', { agent, skill: used, ok, code: ok ? null : 'NO_TOOL', took }],
    [
      'llm',
      {
        agent,
        model: 'deepseek-v4.1-flash',
        mode: 'live',
        ms: 900 + Math.floor(random() * 2500),
        tokens: LLM_TOKENS,
      },
    ],
  ]
  if (random() < 0.3)
    drafts.push(['speech', { agent, text: pick(LINES, random), to: 'Commander', heardBy: ['Commander'] }])
  if (spec.flavor !== 'plan' && random() < 0.25) drafts.push(...planDrafts(agent, state))
  return drafts
}

function planDrafts(agent: string, state: FakeState): readonly Draft[] {
  const task = `t${state.step}-${agent.toLowerCase()}`
  const steps = ['walk to the forest', 'chop 8 logs', 'bring logs to camp'].map((text, i) => ({
    do: text,
    status: i === 0 ? 'done' : i === 1 ? 'running' : 'todo',
  }))
  return [
    [
      'plan.task',
      {
        agent: 'Commander',
        task: {
          id: task,
          milestone: 'm1',
          owner: agent,
          objective: 'Bring 8 logs to the camp chest',
          doneWhen: doneWhen('oak_log'),
          dependsOn: [],
          deadline: null,
          status: 'running',
        },
      },
    ],
    ['plan.worker', { agent, plan: { task, version: 1, steps, blockers: [], eta: null, revision: null } }],
    [
      'plan.report',
      {
        agent,
        to: 'Commander',
        report: {
          task,
          status: 'running',
          progress: '3 of 8 logs',
          blockers: [],
          needs: [],
          eta: '2 min',
          planChanged: null,
        },
      },
    ],
  ]
}

function commanderDrafts(spec: FakeSpec, state: FakeState, random: Random): readonly Draft[] {
  const drafts: Draft[] = [
    [
      'llm',
      { agent: 'Commander', model: 'deepseek-v4.1-flash', mode: 'live', ms: 2200, tokens: LLM_TOKENS * 2 },
    ],
  ]
  if (spec.flavor !== 'plan' && state.step > 0 && state.step % 9 === 0) {
    drafts.push([
      'plan.revision',
      {
        agent: 'Commander',
        document: 'strategy',
        reason: pick(
          ['No iron nearby, moving the search south.', 'Bram refused a task, reassigning it.'],
          random,
        ),
        diff: {},
      },
    ])
  }
  if (spec.flavor === 'failing' && state.step === FAIL_STREAK_FROM_STEP) {
    drafts.push(['error', { agent: 'Lina', where: 'llm', attempt: 2, message: 'LLM request timed out' }])
  }
  return drafts
}

function scriptedDrafts(spec: FakeSpec, state: FakeState): readonly Draft[] {
  if (spec.flavor === 'plan') return planDemoDrafts(state.step)
  const drafts: Draft[] = []
  if (state.step > 0 && state.step % MILESTONE_EVERY_STEPS === 0) {
    const id = MILESTONE_IDS[state.step / MILESTONE_EVERY_STEPS - 1]
    if (id) drafts.push(['milestone', { id, gameMs: state.t * GAME_PER_RUN }])
  }
  if (spec.flavor === 'deaths' && (state.step === 6 || state.step === 12)) {
    drafts.push([
      'death',
      { agent: 'Odo', cause: state.step === 6 ? 'fell from a high place' : 'burned in lava' },
    ])
  }
  if (state.step === 8) drafts.push(['gm.assist', { text: 'gave 3 iron ingots', milestone: null }])
  return drafts
}

function endDrafts(spec: FakeSpec): readonly Draft[] {
  return [
    [
      'run.end',
      {
        runId: spec.id,
        status: spec.endStatus,
        reason: spec.endStatus === 'passed' ? 'success predicate' : 'timeout',
      },
    ],
  ]
}

/** The next batch of events for a run, stamped with run time, and the state after it. */
export function nextEvents(
  spec: FakeSpec,
  state: FakeState,
  random: Random,
): { events: readonly RunEvent[]; state: FakeState } {
  const t = state.t + STEP_RUN_MS
  const now: FakeState = { step: state.step + 1, t }
  const drafts: readonly Draft[] = [
    ...(state.step === 0 ? startEvents(spec) : []),
    ...commanderDrafts(spec, now, random),
    ...WORKERS.flatMap((w) => workerDrafts(spec, w, now, random)),
    ...scriptedDrafts(spec, now),
    ...(spec.endAtStep !== null && now.step >= spec.endAtStep ? endDrafts(spec) : []),
  ]
  const events = drafts.map(([kind, data], i): RunEvent => ({ ...data, t: t + i, kind }))
  return { events, state: now }
}
