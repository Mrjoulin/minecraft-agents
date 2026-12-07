// The skeleton every SimBody skill shares: events, preconditions, simulated time, the success roll,
// abort handling and the effects on the agent. A skill only says what it needs, how long it takes and
// what changes in the world.
import {
  failed,
  succeeded,
  type EventData,
  type EventKind,
  type FailureCode,
  type Missing,
  type SkillResult,
  type SkillSpec,
} from '../../src/contracts/index.js'
import type { Facts } from '../../src/knowledge/index.js'
import { DURATION_JITTER, MS_PER_SECOND, QUICK_FAIL_SECONDS } from './constants.js'
import { isGearItem } from './gear.js'
import type { Rng } from './rng.js'
import type { SleepResult } from './scheduler.js'
import { ageAgent, agentOf, hurt, type SimState } from './state.js'
import type { SkillTiming } from './timings.js'

/** What a skill may use. Never handed to an LLM: agents only get the body handle of `createSimWorld`. */
export interface SimRuntime {
  readonly facts: Facts
  readonly rng: Rng
  timing(skill: string): SkillTiming
  state(): SimState
  update(fn: (state: SimState) => SimState): void
  now(): number
  sleep(ms: number, signal: AbortSignal): Promise<SleepResult>
  record(kind: EventKind, data: EventData): void
  /** Marks the agent busy; returns the name of the skill it was already running, if any. */
  begin(agent: string, skill: string): string | null
  end(agent: string): void
  /** A persona hook may refuse a skill before it starts. */
  intercept(agent: string, skill: string, args: unknown): { readonly detail: string } | null
}

export interface SimCtx {
  readonly agent: string
  readonly sim: SimRuntime
}

/** The result of applying a skill's effects to the world at the moment it completes. */
export type Commit<Out> =
  | { readonly ok: true; readonly state: SimState; readonly out: Out }
  | { readonly ok: false; readonly code: FailureCode; readonly detail: string; readonly state?: SimState }

interface SimPlan<Out> {
  /** Base duration in seconds; it varies a little around this value. */
  readonly seconds: number
  /** Overrides the timing table's success rate (for example by gear). */
  readonly successRate?: number
  /** Health lost when the success roll fails (lava, mobs). */
  readonly failDamage?: number
  /** Applies the effects to the state as it is when the skill completes. */
  readonly commit: (state: SimState) => Commit<Out>
}

export interface Refusal {
  readonly refuse: { readonly code: FailureCode; readonly detail: string }
}

export type Planned<Out> = SimPlan<Out> | Refusal

export interface SimSkillDef<Args, Out> extends Pick<
  SkillSpec<SimCtx, Args, Out>,
  'name' | 'description' | 'args' | 'preconditions'
> {
  /** Code returned when the success roll fails. */
  readonly failsWith: FailureCode
  readonly failDetail: string
  /** Decides, without side effects, how long the call takes and what it does. */
  plan(ctx: SimCtx, args: Args): Planned<Out>
}

export const refuse = (code: FailureCode, detail: string): Refusal => ({ refuse: { code, detail } })

export const done = <Out>(state: SimState, out: Out): Commit<Out> => ({ ok: true, state, out })

export const stop = <Out>(code: FailureCode, detail: string, state?: SimState): Commit<Out> =>
  state ? { ok: false, code, detail, state } : { ok: false, code, detail }

function describeMissing(missing: readonly Missing[]): string {
  return `missing ${missing.map((m) => (m.count && m.count > 1 ? `${m.count} ${m.need}` : m.need)).join(', ')}`
}

/** Missing tools and stations are NO_TOOL; missing materials are NO_MATERIAL. */
function missingCode(missing: readonly Missing[]): FailureCode {
  return missing.some((m) => isGearItem(m.need)) ? 'NO_TOOL' : 'NO_MATERIAL'
}

function jitter(seconds: number, rng: Rng): number {
  return seconds * (1 - DURATION_JITTER + 2 * DURATION_JITTER * rng.next())
}

/** One call in flight: who runs it, how to cancel it and when it began. */
interface Run {
  readonly ctx: SimCtx
  readonly signal: AbortSignal
  readonly startedAt: number
}

async function quickFail<Out>(run: Run, code: FailureCode, detail: string): Promise<SkillResult<Out>> {
  const slept = await run.ctx.sim.sleep(QUICK_FAIL_SECONDS * MS_PER_SECOND, run.signal)
  const took = run.ctx.sim.now() - run.startedAt
  return slept === 'aborted' ? failed('CANCELLED', 'cancelled', took) : failed(code, detail, took)
}

interface Elapsed {
  readonly seconds: number
  readonly damage: number
}

/** Applies a finished call to the world: its effects plus the time that passed for the agent. */
function settle(run: Run, skill: string, state: SimState, elapsed: Elapsed): void {
  const { ctx } = run
  const before = agentOf(ctx.sim.state(), ctx.agent)
  const hurtState = elapsed.damage > 0 ? hurt(state, ctx.agent, elapsed.damage) : state
  const next = ageAgent(hurtState, ctx.agent, elapsed.seconds)
  ctx.sim.update(() => next)
  if (agentOf(next, ctx.agent).deaths > before.deaths) {
    ctx.sim.record('death', { agent: ctx.agent, cause: skill })
  }
}

async function runPlan<Args, Out>(
  def: SimSkillDef<Args, Out>,
  run: Run,
  plan: SimPlan<Out>,
): Promise<SkillResult<Out>> {
  const { sim } = run.ctx
  const seconds = jitter(plan.seconds, sim.rng)
  const slept = await sim.sleep(seconds * MS_PER_SECOND, run.signal)
  const took = sim.now() - run.startedAt
  if (slept === 'aborted') return failed('CANCELLED', 'cancelled', took)
  const rate = plan.successRate ?? sim.timing(def.name).successRate
  if (!sim.rng.chance(rate)) {
    settle(run, def.name, sim.state(), { seconds, damage: plan.failDamage ?? 0 })
    return failed(def.failsWith, def.failDetail, took)
  }
  const commit = plan.commit(sim.state())
  settle(run, def.name, commit.state ?? sim.state(), { seconds, damage: 0 })
  return commit.ok ? succeeded(commit.out, took) : failed(commit.code, commit.detail, took)
}

async function execute<Args, Out>(
  def: SimSkillDef<Args, Out>,
  ctx: SimCtx,
  args: Args,
  signal: AbortSignal,
): Promise<SkillResult<Out>> {
  const run: Run = { ctx, signal, startedAt: ctx.sim.now() }
  const fail = (code: FailureCode, detail: string) => quickFail<Out>(run, code, detail)
  if (signal.aborted) return failed('CANCELLED', 'cancelled before start', 0)
  const busy = ctx.sim.begin(ctx.agent, def.name)
  if (busy !== null) return failed('INTERNAL', `body is busy running ${busy}`, 0)
  try {
    const refusal = ctx.sim.intercept(ctx.agent, def.name, args)
    if (refusal) return await fail('REFUSED', refusal.detail)
    const missing = def.preconditions(ctx, args)
    if (missing.length > 0) return await fail(missingCode(missing), describeMissing(missing))
    const planned = def.plan(ctx, args)
    if ('refuse' in planned) return await fail(planned.refuse.code, planned.refuse.detail)
    return await runPlan(def, run, planned)
  } finally {
    ctx.sim.end(ctx.agent)
  }
}

/** Turns a definition into a skill that follows the contract: events, typed failures, abort handling. */
export function defineSimSkill<Args, Out>(def: SimSkillDef<Args, Out>): SkillSpec<SimCtx, Args, Out> {
  return Object.freeze({
    name: def.name,
    description: def.description,
    args: def.args,
    preconditions: def.preconditions,
    estimate(ctx: SimCtx, args: Args) {
      const planned = def.plan(ctx, args)
      return { seconds: 'refuse' in planned ? QUICK_FAIL_SECONDS : planned.seconds }
    },
    async run(ctx: SimCtx, args: Args, signal: AbortSignal): Promise<SkillResult<Out>> {
      ctx.sim.record('skill.start', { agent: ctx.agent, skill: def.name, args })
      const result = await execute(def, ctx, args, signal)
      ctx.sim.record('skill.end', {
        agent: ctx.agent,
        skill: def.name,
        ok: result.ok,
        code: result.ok ? null : result.code,
        took: result.took,
      })
      return result
    },
  })
}
