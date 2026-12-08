// Reads the true game state over RCON into `MilestoneFacts`, asking only for what the pending milestones need.
import type { Dimension } from '../../contracts/index.js'
import type { ServerConsole } from '../server-console.js'
import { PLACED_BLOCKS, type MilestoneFacts, type Needs, type PlacedBlock } from './milestones.js'
import {
  isObjectiveReady,
  parseDimension,
  parseEntityTest,
  parseItemList,
  parseScoreReading,
} from './rcon-replies.js'

/** Scoreboard objectives that count how often an agent placed a block (an item "used" is a block placed). */
const PLACED_OBJECTIVES: Readonly<Record<PlacedBlock, string>> = Object.freeze({
  chest: 'gm_placed_chest',
  crafting_table: 'gm_placed_table',
  furnace: 'gm_placed_furnace',
})

const END_CRYSTAL_TEST = 'execute in minecraft:the_end if entity @e[type=minecraft:end_crystal]'

function unexpected(command: string, reply: string): Error {
  return new Error(`unexpected reply to "${command}": ${reply.slice(0, 120)}`)
}

/** An agent that is not on the server (disconnected, still logging in) has no state; that is not an error. */
const isOffline = (reply: string): boolean => /No entity was found|No player was found/.test(reply)

async function readInventories(c: ServerConsole, agents: readonly string[]) {
  const inventories: Record<string, Record<string, number>> = {}
  for (const agent of agents) {
    const command = `data get entity ${agent} Inventory`
    const reply = await c.query(command)
    const items = parseItemList(reply)
    if (items) inventories[agent] = items
    else if (!isOffline(reply)) throw unexpected(command, reply)
  }
  return inventories
}

async function readDimensions(c: ServerConsole, agents: readonly string[]) {
  const dimensions: Record<string, Dimension> = {}
  for (const agent of agents) {
    const command = `data get entity ${agent} Dimension`
    const reply = await c.query(command)
    const dimension = parseDimension(reply)
    if (dimension) dimensions[agent] = dimension
    else if (!isOffline(reply)) throw unexpected(command, reply)
  }
  return dimensions
}

async function readAdvancements(c: ServerConsole, agents: readonly string[], wanted: readonly string[]) {
  const earned: Record<string, Set<string>> = {}
  for (const agent of agents) {
    const mine = new Set<string>()
    earned[agent] = mine
    for (const advancement of wanted) {
      const command = `execute if entity @a[name=${agent},advancements={${advancement}=true}]`
      const reply = await c.query(command)
      const count = parseEntityTest(reply)
      if (count === null) throw unexpected(command, reply)
      if (count > 0) mine.add(advancement)
    }
  }
  return earned
}

/** One agent's counter; the objective is created on first use, so only blocks placed after that count. */
async function readPlacedScore(c: ServerConsole, agent: string, objective: string, block: PlacedBlock) {
  const command = `scoreboard players get ${agent} ${objective}`
  const reading = parseScoreReading(await c.query(command))
  if (reading === null) throw unexpected(command, 'unreadable score reply')
  if (reading.kind === 'value') return reading.value
  const create = `scoreboard objectives add ${objective} minecraft.used:minecraft.${block}`
  const created = await c.query(create)
  if (!isObjectiveReady(created)) throw unexpected(create, created)
  return 0
}

async function readPlaced(c: ServerConsole, agents: readonly string[]): Promise<Record<PlacedBlock, number>> {
  const placed: Record<PlacedBlock, number> = { chest: 0, crafting_table: 0, furnace: 0 }
  for (const block of PLACED_BLOCKS) {
    for (const agent of agents) {
      placed[block] += await readPlacedScore(c, agent, PLACED_OBJECTIVES[block], block)
    }
  }
  return placed
}

/** Crystals count only while someone is in the End: with nobody there its chunks may not be loaded. */
async function readCrystals(c: ServerConsole, dimensions: Readonly<Record<string, Dimension>>) {
  if (!Object.values(dimensions).includes('the_end')) return null
  const reply = await c.query(END_CRYSTAL_TEST)
  const count = parseEntityTest(reply)
  if (count === null) throw unexpected(END_CRYSTAL_TEST, reply)
  return count
}

/** Reads what `needs` asks for; throws when the server answers something that is not a reply to the command. */
export async function readFacts(
  console_: ServerConsole,
  agents: readonly string[],
  needs: Needs,
): Promise<MilestoneFacts> {
  const dimensions = needs.dimension ? await readDimensions(console_, agents) : {}
  return {
    agents,
    inventories: needs.inventory ? await readInventories(console_, agents) : {},
    dimensions,
    placed: needs.placed ? await readPlaced(console_, agents) : { chest: 0, crafting_table: 0, furnace: 0 },
    advancements: await readAdvancements(console_, agents, needs.advancements),
    crystalsAlive: needs.crystals ? await readCrystals(console_, dimensions) : null,
  }
}
