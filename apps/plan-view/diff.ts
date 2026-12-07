// Structural diffs between two versions of a plan document. Pure: lists are compared by id, never by position.
import type { PlanStep } from '../../src/contracts/index.js'
import type { FieldChange, ListDiff, StepsDiff } from './plan-types.js'

/** A named, comparable view of one list item: `fields` are what is checked for changes. */
export interface Keyed {
  readonly id: string
  readonly text: string
  readonly fields: Readonly<Record<string, string>>
}

export function changeOf(field: string, from: string, to: string): FieldChange | null {
  return from === to ? null : { field, from, to }
}

function fieldChanges(before: Keyed, after: Keyed): readonly FieldChange[] {
  const names = [...new Set([...Object.keys(before.fields), ...Object.keys(after.fields)])]
  return names.flatMap((name) => {
    const change = changeOf(name, before.fields[name] ?? '', after.fields[name] ?? '')
    return change === null ? [] : [change]
  })
}

/** Items present only in `after` are added, only in `before` removed, in both with different fields changed. */
export function diffKeyed(before: readonly Keyed[], after: readonly Keyed[]): ListDiff {
  const old = new Map(before.map((k) => [k.id, k]))
  const next = new Map(after.map((k) => [k.id, k]))
  const added = after.filter((k) => !old.has(k.id)).map(({ id, text }) => ({ id, text }))
  const removed = before.filter((k) => !next.has(k.id)).map(({ id, text }) => ({ id, text }))
  const changed = after.flatMap((k) => {
    const previous = old.get(k.id)
    const changes = previous === undefined ? [] : fieldChanges(previous, k)
    return changes.length > 0 ? [{ id: k.id, text: k.text, changes }] : []
  })
  return { added, removed, changed }
}

/** A list of plain strings (assumptions, risks, blockers): only additions and removals exist. */
export function diffStrings(before: readonly string[], after: readonly string[]): ListDiff {
  const asKeyed = (items: readonly string[]): readonly Keyed[] =>
    [...new Set(items)].map((s) => ({ id: s, text: s, fields: {} }))
  return diffKeyed(asKeyed(before), asKeyed(after))
}

/** Steps are matched by their text; a repeated text gets an occurrence number so each step has its own key. */
function keyedSteps(steps: readonly PlanStep[]): readonly Keyed[] {
  const seen = new Map<string, number>()
  return steps.map((step) => {
    const n = (seen.get(step.do) ?? 0) + 1
    seen.set(step.do, n)
    return { id: n === 1 ? step.do : `${step.do} #${n}`, text: step.do, fields: { status: step.status } }
  })
}

export interface StepsSnapshot {
  readonly steps: readonly PlanStep[]
  readonly blockers: readonly string[]
  readonly eta: string | null
}

export function diffSteps(before: StepsSnapshot, after: StepsSnapshot): StepsDiff {
  return {
    steps: diffKeyed(keyedSteps(before.steps), keyedSteps(after.steps)),
    blockers: diffStrings(before.blockers, after.blockers),
    eta: changeOf('eta', before.eta ?? '', after.eta ?? ''),
  }
}
