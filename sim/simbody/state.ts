// Immutable world state of one SimBody run and the pure functions that change it. Every function
// returns a new state; nothing is mutated.
import {
  CRYSTALS_TOTAL,
  DRAGON_HEALTH,
  FRAMES_TOTAL,
  MAX_FOOD,
  MAX_HEALTH,
  REGEN_MIN_FOOD,
  REGEN_PER_SECOND,
  RESPAWN_PLACE,
  STARVE_DAMAGE_PER_SECOND,
  HUNGER_SECONDS_PER_POINT,
} from './constants.js'
import { startingPlaces, type PlaceMap } from './places.js'

/** Item name to count. Zero counts are never stored. */
export type Inventory = Readonly<Record<string, number>>

export interface AgentState {
  readonly name: string
  readonly place: string
  readonly inventory: Inventory
  readonly health: number
  readonly food: number
  readonly deaths: number
}

/** Facts about the world as a whole (portals, the stronghold, the End). */
export interface WorldFlags {
  readonly spawnKnown: boolean
  readonly portalLit: boolean
  /** Someone came back from the Nether through the portal. */
  readonly portalReturnTested: boolean
  readonly strongholdKnown: boolean
  readonly portalRoomFound: boolean
  /** Frames of the End portal that hold an eye (0 until the room is found). */
  readonly framesFilled: number
  /** Hidden truth: frames that already held an eye when the room was found. */
  readonly framesPrefilled: number
  readonly crystalsLeft: number
  readonly dragonHealth: number
  /** Places eyes of ender were thrown from, in order. */
  readonly eyeThrows: readonly string[]
}

export interface SimState {
  readonly timeMs: number
  readonly places: PlaceMap
  readonly discovered: readonly string[]
  readonly agents: Readonly<Record<string, AgentState>>
  /** Items stored in chests, by place. */
  readonly containers: Readonly<Record<string, Inventory>>
  /** Blocks placed at a place (chest, crafting_table, furnace, ...). */
  readonly placed: Readonly<Record<string, Inventory>>
  /** Everything the team ever obtained (never decreases); the Game Master measures from it. */
  readonly ledger: Inventory
  readonly flags: WorldFlags
}

export interface AgentInit {
  readonly name: string
  readonly place?: string
  readonly inventory?: Inventory
}

export interface InitialStateOptions {
  readonly places: PlaceMap
  readonly agents: readonly AgentInit[]
  readonly framesPrefilled: number
  readonly discovered?: readonly string[]
  readonly flags?: Partial<WorldFlags>
}

const DEFAULT_PLACE = 'camp'

/** Builds the state at the start of a run: everyone at camp (unless told otherwise), empty hands. */
export function createInitialState(options: InitialStateOptions): SimState {
  const agents = Object.fromEntries(
    options.agents.map((a) => [
      a.name,
      Object.freeze({
        name: a.name,
        place: a.place ?? DEFAULT_PLACE,
        inventory: Object.freeze({ ...(a.inventory ?? {}) }),
        health: MAX_HEALTH,
        food: MAX_FOOD,
        deaths: 0,
      }),
    ]),
  )
  return Object.freeze({
    timeMs: 0,
    places: options.places,
    discovered: Object.freeze([...(options.discovered ?? startingPlaces(options.places))]),
    agents: Object.freeze(agents),
    containers: Object.freeze({}),
    placed: Object.freeze({}),
    ledger: Object.freeze({}),
    flags: Object.freeze({
      spawnKnown: true,
      portalLit: false,
      portalReturnTested: false,
      strongholdKnown: false,
      portalRoomFound: false,
      framesFilled: 0,
      framesPrefilled: options.framesPrefilled,
      crystalsLeft: CRYSTALS_TOTAL,
      dragonHealth: DRAGON_HEALTH,
      eyeThrows: Object.freeze([]),
      ...options.flags,
    }),
  })
}

// ---- inventories -------------------------------------------------------------------------------

export function countOf(inventory: Inventory, item: string): number {
  return inventory[item] ?? 0
}

/** A new inventory with `n` more (or fewer, when negative) of `item`; empty entries disappear. */
export function adjustItem(inventory: Inventory, item: string, n: number): Inventory {
  const next = countOf(inventory, item) + n
  const rest = Object.fromEntries(Object.entries(inventory).filter(([name]) => name !== item))
  return Object.freeze(next > 0 ? { ...rest, [item]: next } : rest)
}

export function addItems(inventory: Inventory, items: Inventory): Inventory {
  return Object.entries(items).reduce((inv, [item, n]) => adjustItem(inv, item, n), inventory)
}

/** The inventory without `items`, or null when something is short. */
export function removeItems(inventory: Inventory, items: Inventory): Inventory | null {
  const short = Object.entries(items).some(([item, n]) => countOf(inventory, item) < n)
  if (short) return null
  return Object.entries(items).reduce((inv, [item, n]) => adjustItem(inv, item, -n), inventory)
}

/** Total of one block over all places. */
export function placedCount(state: SimState, block: string): number {
  return Object.values(state.placed).reduce((sum, inv) => sum + countOf(inv, block), 0)
}

// ---- state updates -----------------------------------------------------------------------------

/** The agent's state; asking for an unknown agent is a programmer error. */
export function agentOf(state: SimState, name: string): AgentState {
  const agent = state.agents[name]
  if (!agent) throw new Error(`SimBody: unknown agent "${name}"`)
  return agent
}

export function patchAgent(state: SimState, name: string, patch: Partial<AgentState>): SimState {
  const agent = agentOf(state, name)
  return Object.freeze({
    ...state,
    agents: Object.freeze({ ...state.agents, [name]: Object.freeze({ ...agent, ...patch }) }),
  })
}

export function withFlags(state: SimState, patch: Partial<WorldFlags>): SimState {
  return Object.freeze({ ...state, flags: Object.freeze({ ...state.flags, ...patch }) })
}

export function discover(state: SimState, place: string): SimState {
  if (state.discovered.includes(place)) return state
  return Object.freeze({ ...state, discovered: Object.freeze([...state.discovered, place]) })
}

/** Puts items into an agent's inventory without counting them as newly obtained (e.g. empty buckets back). */
export function receive(state: SimState, name: string, items: Inventory): SimState {
  return patchAgent(state, name, { inventory: addItems(agentOf(state, name).inventory, items) })
}

/** Puts items into an agent's inventory and into the team ledger: they came from the world. */
export function gain(state: SimState, name: string, items: Inventory): SimState {
  const next = receive(state, name, items)
  return Object.freeze({ ...next, ledger: addItems(next.ledger, items) })
}

/** Counts items as obtained by the team without touching any inventory (crafting already put them there). */
export function credit(state: SimState, items: Inventory): SimState {
  return Object.freeze({ ...state, ledger: addItems(state.ledger, items) })
}

/** Takes items out of an agent's inventory; null when the agent does not have them. */
export function take(state: SimState, name: string, items: Inventory): SimState | null {
  const left = removeItems(agentOf(state, name).inventory, items)
  return left ? patchAgent(state, name, { inventory: left }) : null
}

export function updateContainer(state: SimState, place: string, fn: (inv: Inventory) => Inventory): SimState {
  const current = state.containers[place] ?? Object.freeze({})
  return Object.freeze({ ...state, containers: Object.freeze({ ...state.containers, [place]: fn(current) }) })
}

export function placeBlock(state: SimState, place: string, block: string): SimState {
  const current = state.placed[place] ?? Object.freeze({})
  const next = adjustItem(current, block, 1)
  return Object.freeze({ ...state, placed: Object.freeze({ ...state.placed, [place]: next }) })
}

/** Hurts an agent; at zero health it dies, loses its inventory and wakes up at camp. */
export function hurt(state: SimState, name: string, damage: number): SimState {
  const agent = agentOf(state, name)
  const health = agent.health - Math.max(0, damage)
  if (health > 0) return patchAgent(state, name, { health })
  return patchAgent(state, name, {
    health: MAX_HEALTH,
    food: MAX_FOOD,
    place: RESPAWN_PLACE,
    inventory: Object.freeze({}),
    deaths: agent.deaths + 1,
  })
}

/** Time passes for one agent: hunger grows, health regenerates while fed and drains (never to death) while starving. */
export function ageAgent(state: SimState, name: string, seconds: number): SimState {
  const agent = agentOf(state, name)
  const food = Math.max(0, agent.food - seconds / HUNGER_SECONDS_PER_POINT)
  const regen = food >= REGEN_MIN_FOOD ? seconds * REGEN_PER_SECOND : 0
  const starving = food <= 0 ? seconds * STARVE_DAMAGE_PER_SECOND : 0
  const health = Math.max(1, Math.min(MAX_HEALTH, agent.health + regen - starving))
  return patchAgent(state, name, { food, health })
}

/** True when the End portal frames are all filled. */
export function isEndPortalOpen(state: SimState): boolean {
  return state.flags.framesFilled >= FRAMES_TOTAL
}
