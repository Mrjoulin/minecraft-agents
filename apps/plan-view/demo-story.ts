// TEST DATA for `npm run mission-control -- --demo`: the scripted events of the Plan view's demo run, one list per
// step. The story: a strategy and three tasks, worker plans and reports, a failed step, a worker re-plan, a
// strategy revision with its reason, and Game Master measurements that disagree with a report. It is invented to
// exercise the Plan view and is never shown to an agent. Documents are in demo-data.ts.
import {
  COMMANDER,
  GAME_MS_PER_STEP,
  TASKS,
  strategy,
  strategyRevision,
  type DemoDraft,
  type TaskSpec,
} from './demo-data.js'

export type { DemoDraft } from './demo-data.js'

/** Steps the story covers; nothing happens after this one. */
export const PLAN_DEMO_STEPS = 18

type Step = readonly [string, string]
type Drafts = readonly DemoDraft[]
type Fields = Readonly<Record<string, unknown>>

const task = (id: string, status: string, over: Partial<TaskSpec> = {}): DemoDraft => [
  'plan.task',
  { agent: COMMANDER, task: { ...TASKS[id], ...over, status } },
]

interface WorkerPlan {
  readonly task: string
  readonly version: number
  readonly steps: readonly Step[]
  readonly blockers?: readonly string[]
  readonly eta?: string
  /** Set on a re-plan: the plan carries the reason and a matching `plan.revision` event follows. */
  readonly reason?: string
}

function worker(who: string, plan: WorkerPlan): Drafts {
  const revision = plan.reason === undefined ? null : { reason: plan.reason, at: 'day 1' }
  const document = {
    task: plan.task,
    version: plan.version,
    steps: plan.steps.map(([text, status]) => ({ do: text, status })),
    blockers: plan.blockers ?? [],
    eta: plan.eta ?? null,
    revision,
  }
  const note: Drafts =
    plan.reason === undefined
      ? []
      : [['plan.revision', { agent: who, document: 'worker', reason: plan.reason, diff: {} }]]
  return [['plan.worker', { agent: who, plan: document }], ...note]
}

const report =
  (who: string, taskId: string) =>
  (status: string, progress: string, extra: Fields = {}): DemoDraft => {
    const fields = { task: taskId, status, progress, blockers: [], needs: [], eta: null, planChanged: null }
    return ['plan.report', { agent: who, to: COMMANDER, report: { ...fields, ...extra } }]
  }

const measure = (step: number, id: string, extra: Fields = {}): DemoDraft => [
  'milestone',
  { id, gameMs: step * GAME_MS_PER_STEP, ...extra },
]

const belief = (tasks: Fields): DemoDraft => ['belief', { agent: COMMANDER, tasks }]

const BRAM_PLAN: readonly Step[] = [
  ['find an iron vein', 'done'],
  ['mine 12 iron ore', 'running'],
  ['smelt the ore at camp', 'todo'],
  ['report to the commander', 'todo'],
]
const LINA_PLAN: readonly Step[] = [
  ['go to the lava pool north of camp', 'failed'],
  ['fill 2 lava buckets', 'todo'],
  ['fill 1 water bucket', 'todo'],
  ['return to camp', 'todo'],
]
const LINA_REPLAN: readonly Step[] = [
  ['go to the lava pool north of camp', 'skipped'],
  ['walk to the east cave', 'done'],
  ['fill 2 lava buckets', 'running'],
  ['fill 1 water bucket', 'todo'],
  ['return to camp', 'todo'],
]
const notStarted = (steps: readonly Step[]): readonly Step[] => steps.map(([text]): Step => [text, 'todo'])
const LINA_REASON = 'The first pool was lava under gravel and unreachable; trying the east cave.'

const FIRST_HALF: Readonly<Record<number, () => Drafts>> = {
  1: () => [
    ['plan.strategy', { agent: COMMANDER, strategy: strategy(1) }],
    task('t1', 'assigned'),
    task('t2', 'assigned'),
    task('t3', 'assigned'),
  ],
  2: () => [
    task('t1', 'accepted'),
    task('t2', 'accepted'),
    task('t3', 'accepted'),
    ...worker('Bram', { task: 't1', version: 1, steps: notStarted(BRAM_PLAN) }),
    ...worker('Lina', { task: 't2', version: 1, steps: notStarted(LINA_PLAN) }),
  ],
  3: () => [
    task('t1', 'running'),
    task('t2', 'running'),
    report('Bram', 't1')('running', 'found iron, starting to mine'),
    report('Lina', 't2')('running', 'walking to the lava pool'),
  ],
  4: () => [
    ...worker('Bram', { task: 't1', version: 1, steps: BRAM_PLAN, eta: '6 min' }),
    report('Bram', 't1')('running', '5 of 12 ore mined', { eta: '6 min' }),
  ],
  5: () => [
    task('t3', 'blocked'),
    ...worker('Odo', {
      task: 't3',
      version: 1,
      steps: [
        ['wait for iron ingots from t1', 'running'],
        ['craft pickaxes and swords', 'todo'],
      ],
      blockers: ['t1 is not done'],
    }),
    report('Odo', 't3')('blocked', 'no iron yet', {
      blockers: ['t1 is not done'],
      needs: ['12 iron ingots'],
    }),
  ],
  6: () => [
    task('t2', 'blocked'),
    ...worker('Lina', {
      task: 't2',
      version: 1,
      steps: LINA_PLAN,
      blockers: ['the pool is lava under gravel'],
    }),
    report('Lina', 't2')('blocked', 'first step failed: the pool is unreachable', {
      blockers: ['the pool is lava under gravel'],
      needs: ['another lava source'],
    }),
  ],
  7: () => [
    task('t2', 'running'),
    ...worker('Lina', { task: 't2', version: 2, steps: LINA_REPLAN, eta: '5 min', reason: LINA_REASON }),
    report('Lina', 't2')('running', 'on my way to the east cave', { planChanged: 'moved to the east cave' }),
  ],
  8: () => [
    report('Bram', 't1')('done', 'all 12 iron ingots smelted'),
    measure(8, 'M1', { task: 't1', progress: '9 of 12 iron_ingot in the inventory', done: false }),
    belief({ t1: { status: 'running', progress: 'Bram is still mining' } }),
  ],
  9: () => [
    ['plan.strategy', { agent: COMMANDER, strategy: strategy(2) }],
    strategyRevision(2),
    task('t1', 'done'),
    task('t2', 'running', { objective: 'Bring 3 lava buckets from the east cave to camp' }),
    task('t4', 'assigned'),
    belief({ t1: { status: 'done', progress: 'Bram says he has all 12' } }),
  ],
}

const SECOND_HALF: Readonly<Record<number, () => Drafts>> = {
  10: () => [
    task('t3', 'running'),
    ...worker('Odo', {
      task: 't3',
      version: 2,
      steps: [
        ['wait for iron ingots from t1', 'done'],
        ['craft pickaxes and swords', 'running'],
      ],
      reason: 'Iron arrived, so waiting is over.',
    }),
    report('Odo', 't3')('running', 'crafting tools', { planChanged: 'stopped waiting' }),
  ],
  11: () => [measure(11, 'M1', { task: 't1', progress: '12 of 12 iron_ingot in the inventory', done: true })],
  12: () => [report('Lina', 't2')('running', '2 of 3 lava buckets filled', { eta: '2 min' })],
  13: () => [
    task('t2', 'done'),
    report('Lina', 't2')('done', '3 lava buckets and 1 water bucket in the camp chest'),
    measure(13, 'M2', { task: 't2', progress: '3 lava_bucket in the camp chest', done: true }),
  ],
  14: () => [
    task('t3', 'done'),
    report('Odo', 't3')('done', 'a pickaxe and a sword for all three workers'),
    measure(14, 'm1'),
  ],
  15: () => [
    ['plan.strategy', { agent: COMMANDER, strategy: strategy(3) }],
    strategyRevision(3),
    task('t4', 'accepted'),
  ],
  16: () => [
    ...worker('Bram', {
      task: 't4',
      version: 1,
      steps: [
        ['craft 3 eyes of ender', 'running'],
        ['throw an eye and note the heading', 'todo'],
      ],
    }),
    report('Bram', 't4')('running', 'crafting eyes of ender'),
  ],
  17: () => [report('Bram', 't4')('running', 'first eye thrown, heading south-east', { eta: '10 min' })],
}

/** The events of one step of the demo story (steps count from 1); empty after the story is over. */
export function planDemoDrafts(step: number): Drafts {
  return (FIRST_HALF[step] ?? SECOND_HALF[step])?.() ?? []
}
