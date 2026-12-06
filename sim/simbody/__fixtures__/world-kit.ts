// Test helpers: a small world and a way to run one skill call to its end.
import type { SkillResult } from '../../../src/contracts/index.js'
import { createFacts } from '../../../src/knowledge/index.js'
import type { Position } from '../../../src/runtime/index.js'
import { placePosition } from '../positions.js'
import {
  createSimWorld,
  DEFAULT_PLACES,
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

/** The position of a place of the default map, as the real skills take it. */
export function at(place: string): Position {
  const found = DEFAULT_PLACES[place]
  if (!found) throw new Error(`unknown place "${place}"`)
  return placePosition(found)
}

/** Arguments of `deposit` / `withdraw` for a chest at a place of the default map. */
export function chestAt(place: string, item: string, count: number) {
  return { position: at(place), pattern: item, count }
}

/** The highest id the agent sees for an entity (a mob kind or `end_crystal`) where it stands, or -1. */
export function entityId(world: SimWorld, agent: string, name: string): number {
  const ids = world
    .bodyFor(agent)
    .look()
    .entities.filter((e) => e.name === name)
    .map((e) => e.id)
  return ids.length === 0 ? -1 : Math.max(...ids)
}
