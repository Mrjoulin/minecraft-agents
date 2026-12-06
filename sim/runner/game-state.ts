// Reading the game state over RCON: item counts per team, deaths from the scoreboard, game time.
import type { ServerConsole } from '../../src/gm/index.js'
import { parseClearCount, parseGameTime, parseInventory, parseScore } from './parse-replies.js'
import { DEATHS_OBJECTIVE } from './setup.js'

/** `clear <agent> minecraft:<item> 0` reports how many match without removing anything. */
function clearCountCommand(agent: string, item: string): string {
  return `clear ${agent} minecraft:${item} 0`
}

/** Team-wide count of each item (summed over `agents`). */
export async function fetchCounts(
  console_: ServerConsole,
  agents: readonly string[],
  items: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const counts = new Map<string, number>()
  for (const item of items) {
    let total = 0
    for (const agent of agents) total += parseClearCount(await console_.query(clearCountCommand(agent, item)))
    counts.set(item, total)
  }
  return counts
}

/** Each agent's `deaths` score; agents without a score read as 0. */
export async function fetchDeaths(
  console_: ServerConsole,
  agents: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const deaths = new Map<string, number>()
  for (const agent of agents) {
    deaths.set(agent, parseScore(await console_.query(`scoreboard players get ${agent} ${DEATHS_OBJECTIVE}`)))
  }
  return deaths
}

/** Game time in ticks; throws when the server answers with something else. */
export async function fetchGameTicks(console_: ServerConsole): Promise<number> {
  const reply = await console_.query('time query gametime')
  const ticks = parseGameTime(reply)
  if (ticks === null) throw new Error(`unexpected reply to "time query gametime": ${reply.slice(0, 80)}`)
  return ticks
}

/** What each agent carries, read from the server (the bot's own view can lag behind). */
export async function fetchInventories(
  console_: ServerConsole,
  agents: readonly string[],
): Promise<Record<string, Record<string, number>>> {
  const inventories: Record<string, Record<string, number>> = {}
  for (const agent of agents) {
    inventories[agent] = parseInventory(await console_.query(`data get entity ${agent} Inventory`))
  }
  return inventories
}

export function sumValues(values: ReadonlyMap<string, number>): number {
  let total = 0
  for (const v of values.values()) total += v
  return total
}
