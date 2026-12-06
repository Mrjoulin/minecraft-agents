// Test helpers: a small world and a way to run one skill call to its end.
import type { SkillResult } from '../../../src/contracts/index.js'
import { createFacts } from '../../../src/knowledge/index.js'
import {
  createSimWorld,
  DEFAULT_TIMINGS,
  type AgentInit,
  type SimWorld,
  type SimWorldOptions,
  type Timings,
} from '../index.js'

const facts = createFacts('1.21.4')

/** The default durations with every roll succeeding. */
const ALWAYS: Timings = Object.freeze(
  Object.fromEntries(
    Object.entries(DEFAULT_TIMINGS).map(([name, timing]) => [name, { ...timing, successRate: 1 }]),
  ),
)

/** A world with the real recipe data (loaded once) and every roll succeeding unless told otherwise. */
export function makeWorld(
  agents: readonly (string | AgentInit)[],
  options: Partial<SimWorldOptions> = {},
): SimWorld {
  return createSimWorld({ seed: 11, agents, facts, timings: ALWAYS, ...options })
}

/** Runs one skill call of one agent until it completes in simulated time. */
export async function callSkill(
  world: SimWorld,
  agent: string,
  skill: string,
  args: unknown = {},
): Promise<SkillResult<unknown>> {
  const pending = world.bodyFor(agent).call(skill, args)
  await world.runUntilIdle()
  return pending
}

/** Items of one agent, for short assertions. */
export function items(world: SimWorld, agent: string): Readonly<Record<string, number>> {
  return world.state().agents[agent]?.inventory ?? {}
}
