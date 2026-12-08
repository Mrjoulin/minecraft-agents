// What an agent mind gets from SimBody: skills to call and a look at its own surroundings. It never
// holds the ground-truth state or the Game Master's measurements (rule 3 and 4 in AGENTS.md).
import { failed, type PlaceInfo, type SkillCheck, type SkillResult } from '../../src/contracts/index.js'
import type { Position } from '../../src/runtime/index.js'
import { entitiesAt, type SimEntity } from './entities.js'
import type { SimCtx } from './kit.js'
import { placePosition } from './positions.js'
import type { CallableSkill } from './skills/callable.js'
import { agentOf, type Inventory, type SimState } from './state.js'

/** What one agent sees of its surroundings. */
export interface Look {
  readonly place: string
  readonly dimension: string
  readonly features: readonly string[]
  /** Places the team knows about. */
  readonly knownPlaces: readonly string[]
  /** Where each known place is: what `go_to`, `deposit` and `withdraw` take as a position. */
  readonly positions: Readonly<Record<string, Position>>
  /** The mobs and end crystals here, with the ids `fight`, `shoot`, `barter` and `destroy_crystal` take. */
  readonly entities: readonly SimEntity[]
  readonly agentsHere: readonly string[]
  readonly inventory: Inventory
  readonly health: number
  readonly food: number
}

/** The only handle an agent mind gets: call skills by name, estimate them, look around. */
export interface SimBodyHandle {
  readonly agent: string
  readonly skills: readonly { readonly name: string; readonly description: string }[]
  /** Validates `args` with the skill's schema and runs it; unknown skills and bad arguments are typed failures. */
  call(skill: string, args: unknown, signal?: AbortSignal): Promise<SkillResult<unknown>>
  /** Form check without running: unknown skill or arguments that do not fit the schema. Places are not checked (they are discovered during play). */
  check(skill: string, args: unknown): SkillCheck
  estimate(skill: string, args: unknown): { readonly seconds: number } | null
  look(): Look
  /** The places the team knows (SimBody discovers them during play), in the shape the real body reports. */
  places(): readonly PlaceInfo[]
}

export function lookAt(state: SimState, agent: string): Look {
  const me = agentOf(state, agent)
  const place = state.places[me.place]
  if (!place) throw new Error(`SimBody: agent "${agent}" is at unknown place "${me.place}"`)
  return {
    place: place.name,
    dimension: place.dimension,
    features: place.features,
    knownPlaces: state.discovered,
    positions: Object.fromEntries(
      state.discovered.flatMap((name) => {
        const known = state.places[name]
        return known ? [[name, placePosition(known)]] : []
      }),
    ),
    entities: entitiesAt(place, state.flags.crystalsLeft),
    agentsHere: Object.values(state.agents)
      .filter((a) => a.place === me.place && a.name !== agent)
      .map((a) => a.name),
    inventory: me.inventory,
    health: me.health,
    food: me.food,
  }
}

function knownPlaceInfos(state: SimState): readonly PlaceInfo[] {
  return state.discovered.flatMap((name) => {
    const place = state.places[name]
    if (!place) return []
    const { x, y, z } = placePosition(place)
    return [{ name, kind: 'place', x, y, z, dimension: place.dimension }]
  })
}

export interface BodyDeps {
  readonly ctx: SimCtx
  readonly skills: ReadonlyMap<string, CallableSkill>
}

export function createBodyHandle({ ctx, skills }: BodyDeps): SimBodyHandle {
  return Object.freeze({
    agent: ctx.agent,
    skills: [...skills.values()].map((s) => ({ name: s.name, description: s.description })),
    call(skill: string, args: unknown, signal: AbortSignal = new AbortController().signal) {
      const callable = skills.get(skill)
      if (!callable) return Promise.resolve(failed('INTERNAL', `unknown skill "${skill}"`, 0))
      return callable.call(ctx, args, signal)
    },
    check(skill: string, args: unknown): SkillCheck {
      const callable = skills.get(skill)
      if (!callable)
        return { ok: false, problem: `no skill called "${skill}" (skills: ${[...skills.keys()].join(', ')})` }
      const problem = callable.check(args)
      return problem === null ? { ok: true } : { ok: false, problem }
    },
    estimate: (skill: string, args: unknown) => skills.get(skill)?.estimate(ctx, args) ?? null,
    look: () => lookAt(ctx.sim.state(), ctx.agent),
    places: () => knownPlaceInfos(ctx.sim.state()),
  })
}
