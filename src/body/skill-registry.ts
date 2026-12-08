import type { z } from 'zod'
import type { KnownNames, Missing, SkillResult, SkillSpec } from '../contracts/index.js'

/** One invocation with its arguments decoded and bound. */
export interface PreparedSkill<Ctx, Out> {
  readonly args: unknown
  readonly preconditions: (ctx: Ctx) => readonly Missing[]
  readonly estimate?: (ctx: Ctx) => { readonly seconds: number }
  /** What is wrong with the call given what the body can name, or null (see `SkillSpec.check`). */
  readonly check: (names: KnownNames) => string | null
  readonly run: (ctx: Ctx, signal: AbortSignal) => Promise<SkillResult<Out>>
}

type Preparation<Ctx, Out> =
  | { readonly success: true; readonly data: PreparedSkill<Ctx, Out> }
  | { readonly success: false; readonly error: z.ZodError }

/** A skill that can prepare an invocation from untrusted input. */
export interface RegisteredSkill<Ctx, Out> {
  readonly name: string
  readonly description: string
  readonly args: z.ZodType
  prepare(input: unknown): Preparation<Ctx, Out>
}

/** Registers typed skills and supports dispatch by name at the tool boundary. */
export function createSkillRegistry<Ctx>() {
  const skills = new Map<string, RegisteredSkill<Ctx, unknown>>()

  function register<Args, Out>(spec: SkillSpec<Ctx, Args, Out>): RegisteredSkill<Ctx, Out> {
    if (skills.has(spec.name)) throw new Error(`Duplicate skill: ${spec.name}`)
    const skill: RegisteredSkill<Ctx, Out> = Object.freeze({
      name: spec.name,
      description: spec.description,
      args: spec.args,
      prepare(input: unknown): Preparation<Ctx, Out> {
        const parsed = spec.args.safeParse(input)
        if (!parsed.success) return parsed
        const args = parsed.data
        const estimate = spec.estimate?.bind(spec)
        return {
          success: true,
          data: {
            args,
            preconditions: (ctx) => spec.preconditions(ctx, args),
            check: (names) => spec.check?.(names, args) ?? null,
            ...(estimate && { estimate: (ctx: Ctx) => estimate(ctx, args) }),
            run: (ctx, signal) => spec.run(ctx, args, signal),
          },
        }
      },
    })
    skills.set(skill.name, skill)
    return skill
  }

  return Object.freeze({
    register,
    get: (name: string) => skills.get(name),
    list: (): readonly RegisteredSkill<Ctx, unknown>[] => [...skills.values()],
  })
}

/** Registry used by the body and its skill areas. */
export type SkillRegistry<Ctx> = ReturnType<typeof createSkillRegistry<Ctx>>
