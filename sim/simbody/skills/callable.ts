// Erases the argument type of a skill so a body can call any skill by name with raw arguments.
import { failed, type SkillResult, type SkillSpec } from '../../../src/contracts/index.js'
import { describeIssues } from '../../../src/runtime/index.js'
import type { SimCtx } from '../kit.js'

export interface CallableSkill {
  readonly name: string
  readonly description: string
  /** Validates the arguments with the skill's schema, then runs it. Bad arguments are a typed failure. */
  call(ctx: SimCtx, rawArgs: unknown, signal: AbortSignal): Promise<SkillResult<unknown>>
  /** The problem with the arguments (field, value, what is accepted), or null when they fit the schema. */
  check(rawArgs: unknown): string | null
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
        const problems = describeIssues(parsed.error, rawArgs)
        return Promise.resolve(failed('INTERNAL', `Invalid arguments for ${spec.name}:\n${problems}`, 0))
      }
      return spec.run(ctx, parsed.data, signal)
    },
    check(rawArgs: unknown): string | null {
      const parsed = spec.args.safeParse(rawArgs)
      return parsed.success
        ? null
        : `invalid arguments for ${spec.name}:\n${describeIssues(parsed.error, rawArgs)}`
    },
    estimate(ctx: SimCtx, rawArgs: unknown) {
      const parsed = spec.args.safeParse(rawArgs)
      return parsed.success ? (spec.estimate?.(ctx, parsed.data) ?? null) : null
    },
  })
}
