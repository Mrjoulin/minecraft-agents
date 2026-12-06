// Worker plans: the step plan each worker wrote for its task, with its own revision history.
import { diffSteps } from './diff.js'
import { matchReasons } from './match-reasons.js'
import type { PlanItem } from './parse-events.js'
import type { WorkerPlanVersion, WorkerView } from './plan-types.js'

type WorkerItem = Extract<PlanItem, { type: 'worker' }>

/** The plan the same worker wrote before this one for the same task, if any. */
function previousOf(items: readonly WorkerItem[], at: number): WorkerItem | undefined {
  const item = items[at]
  return items
    .slice(0, at)
    .filter((p) => p.agent === item?.agent && p.plan.task === item.plan.task)
    .at(-1)
}

function versionOf(
  items: readonly WorkerItem[],
  at: number,
  reasons: ReadonlyMap<number, string>,
): WorkerPlanVersion | null {
  const item = items[at]
  if (item === undefined) return null
  const { plan } = item
  const previous = previousOf(items, at)
  return {
    index: at + 1,
    agent: item.agent,
    t: item.t,
    task: plan.task,
    version: plan.version,
    steps: plan.steps,
    blockers: plan.blockers,
    eta: plan.eta,
    reason: reasons.get(item.seq) ?? plan.revision?.reason ?? null,
    reasonAt: plan.revision?.at ?? null,
    diff: previous === undefined ? null : diffSteps(previous.plan, plan),
  }
}

/** One view per worker that wrote a plan, in the order they first appeared. */
export function buildWorkerViews(items: readonly PlanItem[]): readonly WorkerView[] {
  const plans = items.filter((i): i is WorkerItem => i.type === 'worker')
  const notes = items.flatMap((i) => (i.type === 'revision' && i.document === 'worker' ? [i] : []))
  // A worker's first plan for a task is not a revision, so it never takes a reason.
  const revised = plans.filter((_, at) => previousOf(plans, at) !== undefined)
  const reasons = matchReasons(revised, notes)
  const versions = plans.flatMap((_, at) => versionOf(plans, at, reasons) ?? [])
  const agents = [...new Set(versions.map((v) => v.agent))]
  return agents.map((agent) => {
    const history = versions.filter((v) => v.agent === agent)
    return { agent, current: history.at(-1) ?? null, history }
  })
}
