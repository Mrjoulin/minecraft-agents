// Erases the argument type of a skill so a body can call any skill by name with raw arguments.
import { z } from 'zod'
import { failed, type SkillResult, type SkillSpec } from '../../../src/contracts/index.js'
import type { SimCtx } from '../kit.js'

export interface CallableSkill {
  readonly name: string
  readonly description: string
  /** Validates the arguments with the skill's schema, then runs it. Bad arguments are a typed failure. */
  call(ctx: SimCtx, rawArgs: unknown, signal: AbortSignal): Promise<SkillResult<unknown>>
  /** Estimated duration, or null when the arguments are invalid. */
  estimate(ctx: SimCtx, rawArgs: unknown): { readonly seconds: number } | null
}

export function toCallable<Args, Out>(spec: SkillSpec<SimCtx, Args, Out>): CallableSkill {
  return Object.freeze({
    name: spec.name,
    description: spec.description,
    call(ctx: SimCtx, rawArgs: unknown, signal: AbortSignal): Promise<SkillResult<unknown>> {
      const parsed = spec.args.safeParse(rawArgs)
      if (!parsed.success) {
        return Promise.resolve(failed('INTERNAL', `invalid arguments: ${z.prettifyError(parsed.error)}`, 0))
      }
      return spec.run(ctx, parsed.data, signal)
    },
    estimate(ctx: SimCtx, rawArgs: unknown) {
      const parsed = spec.args.safeParse(rawArgs)
      return parsed.success ? (spec.estimate?.(ctx, parsed.data) ?? null) : null
    },
  })
}
