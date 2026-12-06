// Small read helpers shared by the skills: where an agent stands and what is there.
import type { Missing } from '../../../src/contracts/index.js'
import type { SimCtx } from '../kit.js'
import type { Place } from '../places.js'
import { agentOf, countOf, type AgentState, type SimState } from '../state.js'

export interface View {
  readonly state: SimState
  readonly me: AgentState
  readonly place: Place
}

/** The agent, its place and the world right now. */
export function viewOf(ctx: SimCtx): View {
  const state = ctx.sim.state()
  const me = agentOf(state, ctx.agent)
  const place = state.places[me.place]
  if (!place) throw new Error(`SimBody: agent "${me.name}" is at unknown place "${me.place}"`)
  return { state, me, place }
}

export function hasFeature(place: Place, feature: string): boolean {
  return place.features.includes(feature)
}

/** Needs for `count` of `item` in the agent's own inventory. */
export function needItems(view: View, item: string, count = 1): readonly Missing[] {
  return countOf(view.me.inventory, item) >= count ? [] : [{ need: item, count }]
}

/** Needs for every item of a list, summed up. */
export function needAll(view: View, items: Readonly<Record<string, number>>): readonly Missing[] {
  return Object.entries(items).flatMap(([item, n]) => needItems(view, item, n))
}

/** True when a block (chest, crafting_table, furnace) has been placed at the place. */
export function hasStation(state: SimState, place: string, block: string): boolean {
  return countOf(state.placed[place] ?? {}, block) > 0
}
