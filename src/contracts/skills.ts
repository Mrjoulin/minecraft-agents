// Skill contract (docs/dragon/04-skills.md §4.1): one definition used by the executor, the LLM tool
// list, scenario tests and SimBody.
import type { z } from 'zod'

export const FAILURE_CODES = [
  'NO_PATH',
  'NO_TOOL',
  'NO_MATERIAL',
  'TARGET_GONE',
  'INVENTORY_FULL',
  'DANGER',
  'TIMEOUT',
  'CANCELLED',
  'REFUSED',
  'INTERNAL',
] as const

export type FailureCode = (typeof FAILURE_CODES)[number]

export type SkillResult<Out> =
  | { readonly ok: true; readonly out: Out; readonly took: number }
  | { readonly ok: false; readonly code: FailureCode; readonly detail: string; readonly took: number }

/** Something a skill needs before it can run, e.g. `{ need: 'stone_pickaxe' }`. */
export interface Missing {
  readonly need: string
  readonly count?: number
}

/** The names a body can resolve, which plan-time form checks compare a call's arguments with. */
export interface KnownNames {
  /** Places `return_to` and similar skills accept by name; empty when the run injects none. */
  readonly places: readonly string[]
}

/**
 * A skill over some execution context `Ctx` (the real body, or SimBody). `run` must honour the
 * signal, clean up after itself and return a typed failure instead of throwing for expected problems.
 */
export interface SkillSpec<Ctx, Args, Out> {
  readonly name: string
  readonly description: string
  readonly args: z.ZodType<Args>
  preconditions(ctx: Ctx, args: Args): readonly Missing[]
  run(ctx: Ctx, args: Args, signal: AbortSignal): Promise<SkillResult<Out>>
  estimate?(ctx: Ctx, args: Args): { readonly seconds: number }
  /**
   * Form check against the names the body can resolve (e.g. place names), run when a plan is submitted.
   * Returns what is wrong and what would be accepted, or null when the call is well-formed.
   */
  check?(names: KnownNames, args: Args): string | null
}

export function succeeded<Out>(out: Out, took: number): SkillResult<Out> {
  return Object.freeze({ ok: true, out, took })
}

export function failed<Out = never>(code: FailureCode, detail: string, took: number): SkillResult<Out> {
  return Object.freeze({ ok: false, code, detail, took })
}
