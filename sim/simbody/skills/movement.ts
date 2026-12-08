// Movement and world skills: go_to, explore, return_to, place_block, use_portal.
import { z } from 'zod'
import { MS_PER_SECOND, PORTAL_TRAVEL_SECONDS } from '../constants.js'
import { defineSimSkill, done, refuse, stop, type Planned, type SimCtx } from '../kit.js'
import { travelSeconds, type Place } from '../places.js'
import type { Position } from '../../../src/runtime/index.js'
import { PositionSchema, placeAt } from '../positions.js'
import {
  discover,
  isEndPortalOpen,
  patchAgent,
  placeBlock,
  take,
  withFlags,
  type SimState,
} from '../state.js'
import { needItems, viewOf, type View } from './view.js'

const PlaceArgs = z.strictObject({ place: z.string().min(1) })
// The shape of the real `go_to` (`src/body/skills/prototype/skills.ts` on s1-skill-runtime).
const GoToArgs = z.object({
  position: PositionSchema,
  range: z.number().optional(),
  timeoutMs: z.number().positive().optional(),
})
// Shared with the scenario suite (sim/scenarios/README.md, "Skill argument shapes"). Provisional: no real
// skill implements these yet; when a lane lands one, it changes the shape here and in the scenarios.
const ExploreArgs = z.strictObject({
  /** A place name or a feature to look for (village, fortress, lava...). */
  target: z.string().min(1),
  /** How far to search; SimBody has no distances inside a dimension, so it is accepted and ignored. */
  radius: z.number().positive().optional(),
})
const PlaceBlockArgs = z.strictObject({
  item: z.string().min(1),
  /** Where to put it; SimBody places at the agent's place, so it is accepted and ignored. */
  position: PositionSchema.optional(),
})

/** True when walking into the portal at `from` takes you somewhere (it is lit, or the End frames are full). */
function portalUsable(state: SimState, from: Place): boolean {
  const target = from.portalTo ? state.places[from.portalTo] : undefined
  if (!target) return false
  return target.dimension === 'the_end' ? isEndPortalOpen(state) : state.flags.portalLit
}

interface Hop {
  readonly seconds: number
  /** The portal used, when the route changes dimension. */
  readonly via: Place | null
}

/** Walking time inside a dimension, or through a usable portal to another one; null when no way exists. */
function hopTo(state: SimState, from: Place, to: Place, portalSeconds: number): Hop | null {
  if (from.dimension === to.dimension) return { seconds: travelSeconds(from, to), via: null }
  const portal = Object.values(state.places).find((p) => {
    const exit = p.portalTo ? state.places[p.portalTo] : undefined
    return p.dimension === from.dimension && exit?.dimension === to.dimension && portalUsable(state, p)
  })
  const exit = portal?.portalTo ? state.places[portal.portalTo] : undefined
  if (!portal || !exit) return null
  return { seconds: travelSeconds(from, portal) + portalSeconds + travelSeconds(exit, to), via: portal }
}

/** Moves the agent; coming back from the Nether through the portal proves the return path works. */
function arrive(state: SimState, agent: string, from: Place, to: Place): SimState {
  const moved = discover(patchAgent(state, agent, { place: to.name }), to.name)
  const cameBack = from.dimension === 'the_nether' && to.dimension === 'overworld'
  return cameBack ? withFlags(moved, { portalReturnTested: true }) : moved
}

function travelPlan(ctx: SimCtx, view: View, to: Place, skill: string): Planned<{ place: string }> {
  const base = ctx.sim.timing(skill).seconds
  const hop = hopTo(view.state, view.place, to, PORTAL_TRAVEL_SECONDS)
  if (!hop) return refuse('NO_PATH', `no way from ${view.place.name} to ${to.name} (no lit portal)`)
  const from = view.place
  return {
    seconds: base + hop.seconds,
    commit: (state) => done(arrive(state, ctx.agent, from, to), { place: to.name }),
  }
}

function knownPlace(view: View, name: string): Place | null {
  const place = view.state.places[name]
  return place && view.state.discovered.includes(name) ? place : null
}

/**
 * The known place in the agent's dimension that a position falls into. SimBody has no terrain, so
 * `y` is ignored and `range` widens the circle that counts as "close enough".
 */
function knownPlaceAt(view: View, args: z.infer<typeof GoToArgs>): Place | null {
  const known = view.state.discovered.flatMap((name) => view.state.places[name] ?? [])
  const sameDimension = known.filter((p) => p.dimension === view.place.dimension)
  return placeAt(sameDimension, args.position, args.range)
}

export const goTo = defineSimSkill({
  name: 'go_to',
  description: 'Walk to within range of a position',
  args: GoToArgs,
  failsWith: 'NO_PATH',
  failDetail: 'the path was blocked',
  preconditions: () => [],
  plan(ctx, args) {
    const view = viewOf(ctx)
    const to = knownPlaceAt(view, args)
    if (!to) return refuse('NO_PATH', 'no known place in this dimension near that position')
    const travel = travelPlan(ctx, view, to, 'go_to')
    if ('refuse' in travel) return travel
    if (args.timeoutMs !== undefined && travel.seconds * MS_PER_SECOND > args.timeoutMs) {
      return refuse('TIMEOUT', `${to.name} is further than ${args.timeoutMs} ms away`)
    }
    return travel
  },
})

// The shape of the real `approach_player` (`src/body/skills/prototype/skills.ts`).
const ApproachPlayerArgs = z.object({
  name: z.string().min(1),
  range: z.number().optional(),
  timeoutMs: z.number().positive().optional(),
  near: PositionSchema.optional(),
})

/**
 * Where an agent can see `name` from: the same place (SimBody has no sight beyond a place), or the
 * place that `near` hints at. The player must still be there when the walk ends, as with a real follow
 * that loses its target.
 */
function approachDestination(view: View, name: string, near: Position | undefined): Place | null {
  const target = view.state.agents[name]
  if (!target) return null
  if (target.place === view.place.name) return view.place
  return near ? knownPlaceAt(view, { position: near }) : null
}

export const approachPlayer = defineSimSkill({
  name: 'approach_player',
  description: 'Walk to within range of a player; a player out of sight is looked for at `near`',
  args: ApproachPlayerArgs,
  failsWith: 'NO_PATH',
  failDetail: 'could not reach the player',
  preconditions: () => [],
  plan(ctx, args) {
    const view = viewOf(ctx)
    const to = approachDestination(view, args.name, args.near)
    if (!to) return refuse('NO_PATH', `${args.name} is out of sight`)
    const travel = travelPlan(ctx, view, to, 'approach_player')
    if ('refuse' in travel) return travel
    if (args.timeoutMs !== undefined && travel.seconds * MS_PER_SECOND > args.timeoutMs) {
      return refuse('TIMEOUT', `${to.name} is further than ${args.timeoutMs} ms away`)
    }
    const from = view.place
    return {
      seconds: travel.seconds,
      commit(state) {
        const found = state.agents[args.name]?.place === to.name
        if (!found) return stop('NO_PATH', `${args.name} was gone when I got there`)
        return done(arrive(state, ctx.agent, from, to), { place: to.name })
      },
    }
  },
})

export const returnTo = defineSimSkill({
  name: 'return_to',
  description: 'Go back to a known place, through a lit portal if it is in another dimension',
  args: PlaceArgs,
  failsWith: 'NO_PATH',
  failDetail: 'the way back was blocked',
  preconditions: () => [],
  plan(ctx, args) {
    const view = viewOf(ctx)
    const to = knownPlace(view, args.place)
    if (!to) return refuse('NO_PATH', `${args.place} is not a known place`)
    return travelPlan(ctx, view, to, 'return_to')
  },
})

/** Places of the agent's dimension that match a place name or one of its features, nearest first. */
function exploreMatches(view: View, target: string): readonly Place[] {
  return Object.values(view.state.places)
    .filter((p) => p.reveal === 'explore' && p.dimension === view.place.dimension)
    .filter((p) => p.name === target || p.features.includes(target))
    .sort((a, b) => travelSeconds(view.place, a) - travelSeconds(view.place, b))
}

/**
 * Searches the surroundings for a place and walks there; shared by `explore` and `find_fortress`.
 * A match the team already knows costs only the walk, so the second agent to look for the same
 * thing does not fail because the first one found it.
 */
export function explorePlan(ctx: SimCtx, target: string, skill: string): Planned<{ found: string }> {
  const view = viewOf(ctx)
  const found = exploreMatches(view, target)[0]
  if (!found) return refuse('TARGET_GONE', `nothing matching "${target}" found around here`)
  const from = view.place
  const search = view.state.discovered.includes(found.name) ? 'go_to' : skill
  return {
    seconds: ctx.sim.timing(search).seconds + travelSeconds(from, found),
    commit: (state) => done(arrive(state, ctx.agent, from, found), { found: found.name }),
  }
}

export const explore = defineSimSkill({
  name: 'explore',
  description: 'Search the surroundings for a named place or a kind of terrain (ore, lava, village...)',
  args: ExploreArgs,
  failsWith: 'TARGET_GONE',
  failDetail: 'the search found nothing',
  preconditions: () => [],
  plan: (ctx, args) => explorePlan(ctx, args.target, 'explore'),
})

export const placeBlockSkill = defineSimSkill({
  name: 'place_block',
  description: 'Place an item from the inventory (chest, crafting_table, furnace...) where you stand',
  args: PlaceBlockArgs,
  failsWith: 'INTERNAL',
  failDetail: 'the block could not be placed',
  preconditions: (ctx, args) => needItems(viewOf(ctx), args.item),
  plan(ctx, args) {
    const view = viewOf(ctx)
    return {
      seconds: ctx.sim.timing('place_block').seconds,
      commit(state) {
        const spent = take(state, ctx.agent, { [args.item]: 1 })
        if (!spent) return stop('NO_MATERIAL', `no ${args.item} left`)
        return done(placeBlock(spent, view.place.name, args.item), { placed: args.item, at: view.place.name })
      },
    }
  },
})

export const usePortal = defineSimSkill({
  name: 'use_portal',
  description:
    'Step through the portal you stand at (Nether portal, or the End portal once its frames are full)',
  args: z.strictObject({}),
  failsWith: 'NO_PATH',
  failDetail: 'the portal did not take the agent',
  preconditions: () => [],
  plan(ctx) {
    const view = viewOf(ctx)
    const exit = view.place.portalTo ? view.state.places[view.place.portalTo] : undefined
    if (!exit) return refuse('NO_PATH', `there is no portal at ${view.place.name}`)
    if (!portalUsable(view.state, view.place)) return refuse('NO_PATH', 'the portal is not lit')
    const from = view.place
    return {
      seconds: ctx.sim.timing('use_portal').seconds,
      commit: (state) => done(arrive(state, ctx.agent, from, exit), { place: exit.name }),
    }
  },
})
