// Small event builders for the Plan view's tests. Payloads follow the contracts in src/contracts/plans.ts.
import type { RunEvent } from '../../../src/contracts/index.js'

type Fields = Readonly<Record<string, unknown>>

export const ev = (t: number, kind: string, data: Fields = {}): RunEvent => ({ ...data, t, kind })

const has = (item: string, count = 1) => ({ op: 'has', who: 'team', item, count })

export function milestone(id: string, status = 'active', text = `milestone ${id}`) {
  return { id, text, doneWhen: has('stone_pickaxe'), status }
}

function strategy(version: number, over: Fields = {}) {
  return {
    version,
    goal: 'Defeat the Ender Dragon',
    approach: `approach ${version}`,
    milestones: [milestone('m1'), milestone('m2', 'planned')],
    assumptions: [],
    risks: [],
    revision: null,
    ...over,
  }
}

function task(id: string, over: Fields = {}) {
  return {
    id,
    milestone: 'm1',
    owner: 'Bram',
    objective: `objective of ${id}`,
    doneWhen: has('oak_log', 8),
    dependsOn: [],
    deadline: null,
    status: 'assigned',
    ...over,
  }
}

export function plan(
  taskId: string,
  version: number,
  steps: readonly (readonly [string, string])[],
  over: Fields = {},
) {
  return {
    task: taskId,
    version,
    steps: steps.map(([text, status]) => ({ do: text, status })),
    blockers: [],
    eta: null,
    revision: null,
    ...over,
  }
}

function report(taskId: string, status: string, progress: string, over: Fields = {}) {
  return { task: taskId, status, progress, blockers: [], needs: [], eta: null, planChanged: null, ...over }
}

export const strategyEvent = (t: number, version: number, over: Fields = {}) =>
  ev(t, 'plan.strategy', { agent: 'Commander', strategy: strategy(version, over) })

export const taskEvent = (t: number, id: string, over: Fields = {}) =>
  ev(t, 'plan.task', { agent: 'Commander', task: task(id, over) })

export const reportEvent = (
  t: number,
  agent: string,
  taskId: string,
  fields: { status: string; progress: string },
) => ev(t, 'plan.report', { agent, to: 'Commander', report: report(taskId, fields.status, fields.progress) })

export const revisionEvent = (t: number, agent: string, document: 'strategy' | 'worker', reason: string) =>
  ev(t, 'plan.revision', { agent, document, reason, diff: {} })
