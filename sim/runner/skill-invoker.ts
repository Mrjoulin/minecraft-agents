// How skill scenarios call a connected body's registry (S1). An unknown skill is a scenario setup error.
import type { Body, FailureCode, SkillResult } from '../../src/contracts/index.js'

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

/** Optional named-skill operations on a connected S1 body handle. */
export interface SkillAccess {
  readonly hasSkill: (name: string) => boolean
  readonly executeSkill: (
    name: string,
    args: unknown,
    options: { readonly signal: AbortSignal },
  ) => Promise<SkillResult<unknown>>
}

interface SkillAgent {
  readonly name: string
  readonly skillAccess?: SkillAccess
}

/** Builds an invoker for one run. The first argument stays the scenario's existing body map. */
export type SkillInvokerFactory = (
  bodies: Readonly<Record<string, Body>>,
  agents?: readonly SkillAgent[],
) => SkillInvoker

/** Detects the S1 capability when it is present without requiring it from older bodies. */
export function detectSkillCapability(handle: object): SkillAccess | undefined {
  if (!('hasSkill' in handle) || typeof handle.hasSkill !== 'function') return undefined
  if (!('executeSkill' in handle) || typeof handle.executeSkill !== 'function') return undefined
  // The runner and S1 agree on the signatures of the two operations checked above.
  return handle as SkillAccess
}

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

const unavailable = (detail: string): SkillInvocation => ({
  ok: false,
  code: SKILL_UNAVAILABLE,
  detail,
  took: 0,
})

/** Fallback for environments where named skills are unavailable. */
export const unavailableSkillInvoker: SkillInvoker = Object.freeze({
  invokeSkill: (_agent: string, name: string): Promise<SkillInvocation> =>
    Promise.resolve(unavailable(`${name}: ${NO_SKILL_REGISTRY}`)),
})

export const unavailableSkillInvokerFactory: SkillInvokerFactory = () => unavailableSkillInvoker

/** Routes named calls to the selected agent's S1 body when it has the requested skill. */
export const connectedSkillInvokerFactory: SkillInvokerFactory = (_bodies, agents = []) => {
  const skills = new Map(agents.map(({ name, skillAccess }) => [name, skillAccess]))
  const invokeSkill: SkillInvoker['invokeSkill'] = async (agent, name, args, signal) => {
    const access = skills.get(agent)
    if (!access) return unavailable(`${name}: ${NO_SKILL_REGISTRY}`)
    if (!access.hasSkill(name)) return unavailable(`${name}: not registered for ${agent}`)
    return access.executeSkill(name, args, { signal })
  }
  return Object.freeze({ invokeSkill })
}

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
