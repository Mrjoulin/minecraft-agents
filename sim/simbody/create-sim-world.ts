// The SimBody world: one simulated game shared by several agents acting at once. Skills advance a
// simulated clock (no real waiting), and the Game Master side can measure milestones from the state.
import type { EventData, EventKind, RunEvent } from '../../src/contracts/index.js'
import { createFacts, type Facts } from '../../src/knowledge/index.js'
import type { Clock, Position } from '../../src/runtime/index.js'
import { createBodyHandle, lookAt, type SimBodyHandle } from './body-handle.js'
import { FRAMES_TOTAL, FRAME_PREFILLED_CHANCE } from './constants.js'
import type { SimCtx, SimRuntime } from './kit.js'
import { createMilestoneTracker, type MilestoneReport } from './milestones.js'
import { DEFAULT_PLACES, type Place, type PlaceMap } from './places.js'
import { placePosition } from './positions.js'
import { createRng, type Rng } from './rng.js'
import { createRuntime } from './runtime.js'
import { createScheduler, createSimClock, type Scheduler } from './scheduler.js'
import { callableSkills, SIM_SKILLS } from './skills/index.js'
import { agentOf, createInitialState, type AgentInit, type SimState, type WorldFlags } from './state.js'
import { DEFAULT_TIMINGS, mergeTimings, type Timings } from './timings.js'

const GAME_VERSION = '1.21.4'

export type SkillInterceptor = (
  agent: string,
  skill: string,
  args: unknown,
) => { readonly detail: string } | null

export interface SimWorldOptions {
  /** Makes the run reproducible: durations, success rolls, drops and the hidden portal frames. */
  readonly seed: number
  /** Agents by name, or with a starting place and inventory (a synthetic checkpoint). */
  readonly agents: readonly (string | AgentInit)[]
  /** Replaces entries of the default timing table, for example with `timingsFromEvents(...)`. */
  readonly timings?: Timings
  /** Receives every event (`skill.start`, `skill.end`, `death`, `milestone`) as a run log would. */
  readonly record?: (kind: EventKind, data: EventData) => unknown
  readonly places?: PlaceMap
  readonly facts?: Facts
  /** Share a scheduler with the code that drives the agents (and with a run log's clock). */
  readonly scheduler?: Scheduler
  readonly discovered?: readonly string[]
  readonly flags?: Partial<WorldFlags>
  /** Lets a persona hook refuse a skill before it starts; the call then fails with `REFUSED`. */
  readonly beforeSkill?: SkillInterceptor
}

export interface SimWorld {
  readonly clock: Clock
  readonly scheduler: Scheduler
  /** The skill specs (skill contract), for tests and tooling. */
  readonly skills: typeof SIM_SKILLS
  /** Skill context for one agent; give it to a skill's `run`. Never hand it to an LLM. */
  ctxFor(agent: string): SimCtx
  /** What an agent mind receives. */
  bodyFor(agent: string): SimBodyHandle
  /** Ground truth: for the Game Master and tests only. */
  state(): SimState
  /**
   * Where an agent stands (the centre of its place), for wiring a speech bus over SimBody; the minds never
   * see it. Distances between places are real, so hearing and order range work as in the game.
   */
  positionOf(agent: string): Position
  /** Milestones reached so far, with the game time they were first seen (Game Master only). */
  measure(): MilestoneReport
  events(): readonly RunEvent[]
  /** Runs simulated time forward until no skill is waiting. */
  runUntilIdle(): Promise<void>
  advanceBy(ms: number): Promise<void>
}

function placeOf(state: SimState, agent: string): Place {
  const place = state.places[agentOf(state, agent).place]
  if (!place) throw new Error(`SimBody: agent "${agent}" is at an unknown place`)
  return place
}

function toInit(agent: string | AgentInit): AgentInit {
  return typeof agent === 'string' ? { name: agent } : agent
}

/** Each portal frame holds an eye from the start with a small chance; only the Game Master knows. */
function countPrefilledFrames(rng: Rng): number {
  return Array.from({ length: FRAMES_TOTAL }, () => rng.chance(FRAME_PREFILLED_CHANCE)).filter(Boolean).length
}

function initialState(options: SimWorldOptions, rng: Rng): SimState {
  return createInitialState({
    places: options.places ?? DEFAULT_PLACES,
    agents: options.agents.map(toInit),
    framesPrefilled: countPrefilledFrames(rng),
    ...(options.discovered ? { discovered: options.discovered } : {}),
    ...(options.flags ? { flags: options.flags } : {}),
  })
}

/** Creates a simulated game for the given agents. */
export function createSimWorld(options: SimWorldOptions): SimWorld {
  const scheduler = options.scheduler ?? createScheduler()
  const rng = createRng(options.seed)
  const log: RunEvent[] = []
  let current = initialState(options, rng)
  const state = (): SimState => ({ ...current, timeMs: scheduler.now() })

  function record(kind: EventKind, data: EventData): void {
    log.push(Object.freeze({ ...data, t: scheduler.now(), kind }))
    options.record?.(kind, data)
  }

  const tracker = createMilestoneTracker({ state, now: () => scheduler.now(), record })
  const runtime: SimRuntime = createRuntime({
    facts: options.facts ?? createFacts(GAME_VERSION),
    rng,
    timings: mergeTimings(DEFAULT_TIMINGS, options.timings),
    scheduler,
    getState: state,
    setState: (next) => {
      current = next
    },
    record,
    onChange: () => {
      tracker.update()
    },
    intercept: (agent, skill, args) => options.beforeSkill?.(agent, skill, args) ?? null,
  })
  const callables = new Map(Object.entries(callableSkills()))

  const ctxFor = (agent: string): SimCtx => {
    lookAt(current, agent) // throws for an unknown agent
    return Object.freeze({ agent, sim: runtime })
  }

  return Object.freeze({
    clock: createSimClock(scheduler),
    scheduler,
    skills: SIM_SKILLS,
    ctxFor,
    bodyFor: (agent: string) => createBodyHandle({ ctx: ctxFor(agent), skills: callables }),
    state,
    positionOf: (agent: string) => placePosition(placeOf(current, agent)),
    measure: () => tracker.report(),
    events: () => [...log],
    runUntilIdle: () => scheduler.runUntilIdle(),
    advanceBy: (ms: number) => scheduler.advanceBy(ms),
  })
}
