// Plan-time form check of a worker's steps (docs/dragon/03-planning-and-status.md §3.6): every step names a
// skill the body has, with arguments that fit its schema and name only places the body can resolve. A plan
// that fails goes back to the worker's LLM with these messages; code never edits the steps (rule 2).
import type { PlannedStep, SkillPort } from '../../../contracts/index.js'

/** A plan the worker could not make valid, with the problems of its last attempt. */
export class PlanRejectedError extends Error {
  readonly problems: readonly string[]

  constructor(problems: readonly string[]) {
    super(planRejection(problems))
    this.name = 'PlanRejectedError'
    this.problems = problems
  }
}

/** One message per step the body would refuse, numbered from 1 as the worker's plan lists them. */
export function stepProblems(skills: SkillPort, steps: readonly PlannedStep[]): readonly string[] {
  return steps.flatMap((step, i) => {
    const checked = skills.check(step.skill, step.args)
    return checked.ok ? [] : [`step ${i + 1} ("${step.do}", skill ${step.skill}): ${checked.problem}`]
  })
}

/** The text sent back to the model: what was wrong, and that nothing was run. */
function planRejection(problems: readonly string[]): string {
  return `your plan was not accepted and nothing was run. Fix these steps and send the whole plan again:\n${problems.join('\n')}`
}
