// The default skill invoker (task P5): runs a scenario's skill calls through each agent's body skill registry
// (task S1). The registry validates the arguments with the skill's zod schema and answers a bad call as a
// failed result; an unknown skill name is reported as "not available", which ends the run as `error`.
import { failed } from '../../src/contracts/index.js'
import {
  SKILL_UNAVAILABLE,
  type SkillInvocation,
  type SkillInvoker,
  type SkillRunner,
} from './skill-invoker.js'

export const UNKNOWN_SKILL = 'is not registered in the body skill registry'

/** Builds the invoker over the connected agents' skill runners (by agent name). */
export function createRegistrySkillInvoker(runners: Readonly<Record<string, SkillRunner>>): SkillInvoker {
  async function invokeSkill(
    agent: string,
    name: string,
    args: unknown,
    signal: AbortSignal,
  ): Promise<SkillInvocation> {
    const runner = runners[agent]
    if (!runner) return failed('INTERNAL', `no connected agent named "${agent}"`, 0)
    if (!runner.has(name)) {
      return { ok: false, code: SKILL_UNAVAILABLE, detail: `${name} ${UNKNOWN_SKILL}`, took: 0 }
    }
    if (signal.aborted) return failed('CANCELLED', 'run cancelled before the skill started', 0)
    return runner.run(name, args, signal)
  }
  return Object.freeze({ invokeSkill })
}
