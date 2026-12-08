// One measuring pass: of the milestones a scenario lists, read the state the still-pending ones need and
// return the ones that now hold. Each milestone is reported once; the caller passes what it already has.
import type { ServerConsole } from '../server-console.js'
import { evaluateMilestones, measurableIds, needsOf, type MilestoneId } from './milestones.js'
import { readFacts } from './read-facts.js'

export interface MeasurePass {
  /** Milestone ids from the scenario's `measure`; ids this module does not know are left alone. */
  readonly measure: readonly string[]
  readonly agents: readonly string[]
  readonly console: ServerConsole
  /** Ids already reached in this run: they cost no further reading. */
  readonly reached: ReadonlySet<string>
}

/** The pending milestones whose exit condition holds in the true game state right now. */
export async function measureReached(pass: MeasurePass): Promise<readonly MilestoneId[]> {
  const pending = measurableIds(pass.measure).filter((id) => !pass.reached.has(id))
  if (pending.length === 0) return []
  const facts = await readFacts(pass.console, pass.agents, needsOf(pending))
  return evaluateMilestones(pending, facts)
}
