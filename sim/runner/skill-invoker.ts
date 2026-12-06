// How skill scenarios call skills (task E1). A scenario's `act` names a skill; the invoker resolves it from
// the registry the body provides (task S1) and runs it for one agent. Until that registry exists the default
// invoker answers "not available yet", and the run ends as `error` with that reason instead of a failed skill.
import type { FailureCode, SkillResult } from '../../src/contracts/index.js'

/** Code of the failure the default invoker returns; not a skill failure, so it is not a `FailureCode`. */
export const SKILL_UNAVAILABLE = 'SKILL_UNAVAILABLE'

export type SkillInvocation =
  | { readonly ok: true; readonly out: unknown; readonly took: number }
  | {
      readonly ok: false
      readonly code: FailureCode | typeof SKILL_UNAVAILABLE
      readonly detail: string
      readonly took: number
    }

/** Runs a named skill for an agent; implemented on top of the body's skill registry (S1). */
export interface SkillInvoker {
  readonly invokeSkill: (
    agent: string,
    name: string,
    args: unknown,
    signal: AbortSignal,
  ) => Promise<SkillInvocation>
}

/** What one connected agent's body offers for running skills by name (the body's skill registry, S1). */
export interface SkillRunner {
  readonly has: (name: string) => boolean
  readonly run: (name: string, args: unknown, signal: AbortSignal) => Promise<SkillResult<unknown>>
}

/** Builds the invoker of one run from the skill runners of the agents the runner connected (by name). */
export type SkillInvokerFactory = (runners: Readonly<Record<string, SkillRunner>>) => SkillInvoker

/** Thrown into a scenario's `act` when the skill it asked for is not registered; the run ends as `error`. */
export class SkillUnavailableError extends Error {
  constructor(
    readonly skill: string,
    detail: string,
  ) {
    super(`skill "${skill}" is not available yet: ${detail}`)
    this.name = 'SkillUnavailableError'
  }
}

export const NO_SKILL_REGISTRY = 'no skill registry is wired into the runner (task S1)'

/** The default: every skill is "not available yet". */
export const unavailableSkillInvoker: SkillInvoker = Object.freeze({
  invokeSkill: (_agent: string, name: string): Promise<SkillInvocation> =>
    Promise.resolve({ ok: false, code: SKILL_UNAVAILABLE, detail: `${name}: ${NO_SKILL_REGISTRY}`, took: 0 }),
})

export const unavailableSkillInvokerFactory: SkillInvokerFactory = () => unavailableSkillInvoker

/** What `ctx.invokeSkill` is: the invoker bound to the run's signal, throwing for "not available". */
export function bindInvoker(
  invoker: SkillInvoker,
  signal: AbortSignal,
): (agent: string, name: string, args?: unknown) => Promise<SkillInvocation> {
  return async (agent, name, args = {}) => {
    const result = await invoker.invokeSkill(agent, name, args, signal)
    if (!result.ok && result.code === SKILL_UNAVAILABLE) throw new SkillUnavailableError(name, result.detail)
    return result
  }
}
