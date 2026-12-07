// TEST DATA for `npm run mission-control -- --demo` (see demo-story.ts): the documents of a scripted run in which a commander writes a strategy,
// assigns three tasks, workers plan and report, one step fails, plans are revised and the Game Master measures
// some of it. Everything here is invented to exercise the Plan view and is never shown to an agent. Payloads
// follow the contracts in src/contracts/plans.ts and src/contracts/events.ts.
import type { EventKind } from '../../src/contracts/index.js'

export type DemoDraft = readonly [EventKind, Readonly<Record<string, unknown>>]

export const COMMANDER = 'Commander'
export const GAME_MS_PER_STEP = 16_000
const DEMO = '[demo data]'

const REVISION_REASONS: Readonly<Record<number, string>> = {
  2: 'The lava pool north of camp was under gravel and unreachable; the portal will be cast from buckets.',
  3: 'Iron tools are done for everyone; moving to the portal and the stronghold search.',
}

export const strategyRevision = (version: number): DemoDraft => [
  'plan.revision',
  { agent: COMMANDER, document: 'strategy', reason: REVISION_REASONS[version] ?? '', diff: {} },
]

const has = (who: unknown, item: string, count: number) => ({ op: 'has', who, item, count })
const agent = (name: string) => ({ agent: name })

const MILESTONES = {
  m1: {
    id: 'm1',
    text: 'Iron tools for every worker',
    doneWhen: { op: 'all', of: [has('each_worker', 'iron_pickaxe', 1), has('each_worker', 'iron_sword', 1)] },
  },
  m2: {
    id: 'm2',
    text: 'Nether portal at camp',
    doneWhen: { op: 'placed', block: 'nether_portal', near: 'camp', radius: 30, count: 1 },
  },
  m3: { id: 'm3', text: 'Blaze rods for the eyes of ender', doneWhen: has('team', 'blaze_rod', 7) },
  m4: {
    id: 'm4',
    text: 'Find the stronghold',
    doneWhen: { op: 'at', who: 'Bram', place: 'stronghold', radius: 10 },
  },
} as const

const withStatus = (id: keyof typeof MILESTONES, status: string) => ({ ...MILESTONES[id], status })

export function strategy(version: number): Readonly<Record<string, unknown>> {
  const base = { version, goal: 'Defeat the Ender Dragon' }
  if (version === 1)
    return {
      ...base,
      approach: `${DEMO} Iron gear first, then a portal built from lava and water at camp.`,
      milestones: [withStatus('m1', 'active'), withStatus('m2', 'planned'), withStatus('m3', 'planned')],
      assumptions: [`${DEMO} A lava pool lies north of camp`],
      risks: [`${DEMO} Lina avoids animals, so no food runs for her`],
      revision: null,
    }
  const revision = {
    reason: REVISION_REASONS[version] ?? '',
    at: version === 2 ? 'day 1, 10:40' : 'day 1, 11:20',
  }
  return {
    ...base,
    approach:
      version === 2
        ? `${DEMO} Iron gear first, then a bucket-cast portal from the east cave; the stronghold search starts early.`
        : `${DEMO} Portal now, stronghold search in parallel, blaze rods after the portal.`,
    milestones:
      version === 2
        ? [
            withStatus('m1', 'active'),
            withStatus('m2', 'active'),
            withStatus('m3', 'planned'),
            withStatus('m4', 'planned'),
          ]
        : [
            withStatus('m1', 'done'),
            withStatus('m2', 'active'),
            withStatus('m3', 'planned'),
            withStatus('m4', 'active'),
          ],
    assumptions: [`${DEMO} The east cave has lava`],
    risks: [`${DEMO} Night falls at 13:00`],
    revision,
  }
}

export interface TaskSpec {
  readonly id: string
  readonly owner: string
  readonly milestone: string
  readonly objective: string
  readonly doneWhen: unknown
  readonly dependsOn: readonly string[]
  readonly deadline: string | null
}

export const TASKS: Readonly<Record<string, TaskSpec>> = {
  t1: {
    id: 't1',
    owner: 'Bram',
    milestone: 'm1',
    objective: 'Mine and smelt 12 iron ingots',
    doneWhen: has(agent('Bram'), 'iron_ingot', 12),
    dependsOn: [],
    deadline: 'day 1, 10:30',
  },
  t2: {
    id: 't2',
    owner: 'Lina',
    milestone: 'm2',
    objective: 'Bring 2 lava buckets and 1 water bucket to camp',
    doneWhen: has(agent('Lina'), 'lava_bucket', 2),
    dependsOn: [],
    deadline: 'day 1, 11:00',
  },
  t3: {
    id: 't3',
    owner: 'Odo',
    milestone: 'm1',
    objective: 'Craft an iron pickaxe and sword for every worker',
    doneWhen: has('each_worker', 'iron_pickaxe', 1),
    dependsOn: ['t1'],
    deadline: 'day 1, 11:00',
  },
  t4: {
    id: 't4',
    owner: 'Bram',
    milestone: 'm4',
    objective: 'Throw eyes of ender from camp and mark the first heading',
    doneWhen: { op: 'at', who: 'Bram', place: 'stronghold', radius: 10 },
    dependsOn: ['t3'],
    deadline: null,
  },
}
