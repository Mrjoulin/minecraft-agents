// Test fixture, never shown to agents: helpers for the scripted team that plays M0-M8 in SimBody.
import type { FailureCode } from '../../../src/contracts/index.js'
import type { Position } from '../../../src/runtime/index.js'
import type { SimBodyHandle } from '../body-handle.js'

const MAX_ATTEMPTS = 15
const EAT_BELOW_FOOD = 12
const RETRYABLE: ReadonlySet<FailureCode> = new Set([
  'DANGER',
  'TARGET_GONE',
  'INTERNAL',
  'NO_PATH',
  'TIMEOUT',
])
const COOKED = ['cooked_beef', 'cooked_porkchop', 'cooked_mutton'] as const
const RESTOCK_FOOD = 6
const MAX_PERCHES = 40

interface Gate {
  readonly wait: Promise<void>
  open(): void
}

/** A one-shot signal one scripted agent raises for the others. */
function createGate(): Gate {
  let open: () => void = () => undefined
  const wait = new Promise<void>((resolve) => {
    open = resolve
  })
  return {
    wait,
    open: () => {
      open()
    },
  }
}

export interface Gates {
  readonly iron: Gate
  readonly gear: Gate
  readonly food: Gate
  readonly supplies: Gate
  readonly portal: Gate
  readonly bramNether: Gate
  readonly cleoNether: Gate
  readonly stronghold: Gate
  readonly portalOpen: Gate
  readonly crystalsDone: Gate
}

export function createGates(): Gates {
  return {
    iron: createGate(),
    gear: createGate(),
    food: createGate(),
    supplies: createGate(),
    portal: createGate(),
    bramNether: createGate(),
    cleoNether: createGate(),
    stronghold: createGate(),
    portalOpen: createGate(),
    crystalsDone: createGate(),
  }
}

export function have(body: SimBodyHandle, item: string): number {
  return body.look().inventory[item] ?? 0
}

async function refuel(body: SimBodyHandle): Promise<void> {
  const look = body.look()
  if (look.food > EAT_BELOW_FOOD) return
  if (COOKED.some((f) => (look.inventory[f] ?? 0) > 0)) await body.call('eat', {})
}

/**
 * Calls a skill and retries when the failure is the kind a real policy would try again (a lost
 * roll, a mob that won); a structural failure (no tool, no material) means the script is wrong.
 */
export async function must(body: SimBodyHandle, skill: string, args: unknown = {}): Promise<unknown> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    await refuel(body)
    const result = await body.call(skill, args)
    if (result.ok) return result.out
    if (!RETRYABLE.has(result.code)) {
      throw new Error(`${body.agent} ${skill} ${JSON.stringify(args)}: ${result.code} ${result.detail}`)
    }
  }
  throw new Error(`${body.agent} ${skill} ${JSON.stringify(args)}: still failing after ${MAX_ATTEMPTS} tries`)
}

/** Takes cooked food from the camp chest, if there is any; a missing stack is not a problem here. */
export async function restock(body: SimBodyHandle): Promise<void> {
  for (const item of COOKED) await body.call('withdraw', chestArgs(body, item, RESTOCK_FOOD))
}

/** Where the agent stands, as a position the real skills take (the team's chest is at camp). */
function hereOf(body: SimBodyHandle): Position {
  const look = body.look()
  const here = look.positions[look.place]
  if (!here) throw new Error(`${body.agent} is at ${look.place}, which it does not know`)
  return here
}

function chestArgs(body: SimBodyHandle, item: string, count: number) {
  return { position: hereOf(body), pattern: item, count }
}

/** `go_to` for a place the agent knows, by the position it was told for it. */
export async function goToPlace(body: SimBodyHandle, place: string): Promise<unknown> {
  const position = body.look().positions[place]
  if (!position) throw new Error(`${body.agent} does not know a place called ${place}`)
  return must(body, 'go_to', { position })
}

/** Puts up to `count` of an item into the chest where the agent stands. */
export function deposit(body: SimBodyHandle, item: string, count: number): Promise<unknown> {
  return must(body, 'deposit', chestArgs(body, item, count))
}

/** Takes up to `count` of an item out of the chest where the agent stands. */
export function withdraw(body: SimBodyHandle, item: string, count: number): Promise<unknown> {
  return must(body, 'withdraw', chestArgs(body, item, count))
}

/** The id of a mob or crystal the agent sees where it stands (the highest id when several stand). */
export function entityHere(body: SimBodyHandle, name: string): number {
  const ids = body
    .look()
    .entities.filter((e) => e.name === name)
    .map((e) => e.id)
  if (ids.length === 0) throw new Error(`${body.agent} sees no ${name} at ${body.look().place}`)
  return Math.max(...ids)
}

/** Reads a number field of a skill's output (`out` is unknown to the caller). */
function outNumber(out: unknown, key: string): number {
  const value = typeof out === 'object' && out !== null ? (out as Record<string, unknown>)[key] : undefined
  return typeof value === 'number' ? value : Number.NaN
}

/** Repeats a skill until the agent holds `target` of `item`; `args` may be read afresh on every call. */
export async function until(
  body: SimBodyHandle,
  target: { item: string; count: number },
  skill: string,
  args: unknown,
): Promise<void> {
  while (have(body, target.item) < target.count) {
    await must(body, skill, typeof args === 'function' ? (args as () => unknown)() : args)
  }
}

/** Fights perch after perch until the dragon is dead (shared by every scripted fighter). */
export async function fightUntilDead(body: SimBodyHandle): Promise<void> {
  for (let perch = 0; perch < MAX_PERCHES; perch++) {
    if (body.look().place !== 'end_island') return // died and woke up at camp: the others finish the fight
    const result = await body.call('fight_dragon', {})
    if (result.ok && outNumber(result.out, 'dragonHealth') <= 0) return
    if (!result.ok && result.detail.includes('dead')) return
  }
  throw new Error(`${body.agent}: the dragon did not die`)
}
