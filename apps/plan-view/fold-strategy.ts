// The commander's strategy: every version it wrote, why each was written, and what changed against the one before.
import type { Milestone } from '../../src/contracts/index.js'
import { criterionText } from './criterion-text.js'
import { changeOf, diffKeyed, diffStrings, type Keyed } from './diff.js'
import { matchReasons } from './match-reasons.js'
import type { PlanItem } from './parse-events.js'
import type { MeasuredMilestone, MilestoneView, StrategyDiff, StrategyVersion } from './plan-types.js'
import { taskKeyed, taskStates } from './fold-tasks.js'

type StrategyItem = Extract<PlanItem, { type: 'strategy' }>

function milestoneKeyed(m: Milestone): Keyed {
  return {
    id: m.id,
    text: m.text,
    fields: { text: m.text, status: m.status, doneWhen: criterionText(m.doneWhen) },
  }
}

function milestoneView(m: Milestone, reached: ReadonlyMap<string, MeasuredMilestone>): MilestoneView {
  return {
    id: m.id,
    text: m.text,
    status: m.status,
    doneWhen: criterionText(m.doneWhen),
    measured: reached.get(m.id) ?? null,
  }
}

interface Pair {
  readonly before: StrategyItem
  readonly after: StrategyItem
  /** Tasks at the end of each version's lifespan: just before the next version was written. */
  readonly tasksBefore: readonly Keyed[]
  readonly tasksAfter: readonly Keyed[]
}

function diffOf({ before, after, tasksBefore, tasksAfter }: Pair): StrategyDiff {
  const a = before.strategy
  const b = after.strategy
  return {
    fromVersion: a.version,
    toVersion: b.version,
    approach: changeOf('approach', a.approach, b.approach),
    milestones: diffKeyed(a.milestones.map(milestoneKeyed), b.milestones.map(milestoneKeyed)),
    tasks: diffKeyed(tasksBefore, tasksAfter),
    assumptions: diffStrings(a.assumptions, b.assumptions),
    risks: diffStrings(a.risks, b.risks),
  }
}

/**
 * Every strategy version in log order. A version's tasks are the task states when the next version was written
 * (or now, for the newest), so a diff shows the tasks that were added or changed while the later version was in
 * force. Tasks cannot be removed by events, so the task diff never lists removals.
 */
export function buildStrategyVersions(
  items: readonly PlanItem[],
  reached: readonly MeasuredMilestone[],
): readonly StrategyVersion[] {
  const versions = items.filter((i): i is StrategyItem => i.type === 'strategy')
  const notes = items.flatMap((i) => (i.type === 'revision' && i.document === 'strategy' ? [i] : []))
  const reasons = matchReasons(versions.slice(1), notes)
  const reachedById = new Map(reached.map((m) => [m.id, m]))
  const tasksAtEnd = versions.map((_, i) =>
    taskStates(items, versions[i + 1]?.seq ?? Infinity).map(taskKeyed),
  )
  return versions.map((item, i) => {
    const { strategy } = item
    const before = versions[i - 1]
    const diff =
      before === undefined
        ? null
        : diffOf({
            before,
            after: item,
            tasksBefore: tasksAtEnd[i - 1] ?? [],
            tasksAfter: tasksAtEnd[i] ?? [],
          })
    return {
      index: i + 1,
      version: strategy.version,
      agent: item.agent,
      t: item.t,
      goal: strategy.goal,
      approach: strategy.approach,
      milestones: strategy.milestones.map((m) => milestoneView(m, reachedById)),
      assumptions: strategy.assumptions,
      risks: strategy.risks,
      reason: reasons.get(item.seq) ?? strategy.revision?.reason ?? null,
      reasonAt: strategy.revision?.at ?? null,
      diff,
    }
  })
}
