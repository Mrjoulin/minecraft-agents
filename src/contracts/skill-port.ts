// The port through which an agent acts (task A1): what the agent's runtime may do with a body's skills,
// as an interface. The real body (S1) and SimBody both implement it, so `agents` never imports `body`.
import type { SkillResult } from './skills.js'

/** What an agent may know about one skill: its name, what it does and the shape of its arguments. */
export interface SkillInfo {
  readonly name: string
  readonly description: string
  /** JSON Schema of the skill's arguments, derived from its zod schema. */
  readonly args: Readonly<Record<string, unknown>>
}

/**
 * The result of checking a call's form before it runs: the skill exists, the arguments fit its schema and
 * name only things the body can name (places). `problem` says what is wrong and what would be accepted,
 * so it can go back to the model as is. The check never changes the call (rule 2 in AGENTS.md).
 */
export type SkillCheck = { readonly ok: true } | { readonly ok: false; readonly problem: string }

export interface SkillPortRunOptions {
  /** Cancels the run; the skill cleans up and returns a `CANCELLED` failure. */
  readonly signal?: AbortSignal
}

/** Named skills of one body, callable with raw (untrusted) arguments. */
export interface SkillPort {
  list(): readonly SkillInfo[]
  has(name: string): boolean
  /** Validates the arguments and runs the skill; unknown skills and bad arguments are typed failures. */
  run(name: string, args: unknown, options?: SkillPortRunOptions): Promise<SkillResult<unknown>>
  /** Checks a call's form without running it (plan time); see `SkillCheck`. */
  check(name: string, args: unknown): SkillCheck
  /** Expected duration of a call, or null when the skill or its arguments are unknown or it has no estimate. */
  estimate(name: string, args: unknown): { readonly seconds: number } | null
}
