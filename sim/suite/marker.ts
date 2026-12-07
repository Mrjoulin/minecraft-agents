// Scenario markers for skill scenarios. Success predicates only see item counts, deaths, game time and
// milestones, but many skills succeed by being somewhere or by a mob being dead. The scenario's `act` then
// checks that condition over RCON (ground truth, not the bot's view) and hands the agent one marker item;
// the success predicate waits for that item. The marker is the scenario's own verdict, never a hint to agents.
import type { ScenarioPredicate } from '../../src/contracts/index.js'
import type { ServerConsole } from '../../src/gm/index.js'

/** An item no scenario kit contains and no skill ever collects. */
export const MARKER_ITEM = 'barrier'

const COUNT_REPLY = /count: (\d+)/
const PASSED_REPLY = /Test passed/

export const markerReached: ScenarioPredicate = ({ team }) => team.count(MARKER_ITEM) >= 1

export async function markPassed(rcon: ServerConsole, agent: string): Promise<void> {
  await rcon.query(`give ${agent} minecraft:${MARKER_ITEM} 1`)
}

/** How many entities match `selector`, e.g. `@e[type=minecraft:zombie,tag=e1-target]`. */
export async function countEntities(rcon: ServerConsole, selector: string): Promise<number> {
  const reply = await rcon.query(`execute if entity ${selector}`)
  const count = COUNT_REPLY.exec(reply)?.[1]
  if (count !== undefined) return Number(count)
  return PASSED_REPLY.test(reply) ? 1 : 0
}

/** True when `agent` is in `dimension` ("overworld", "the_nether" or "the_end"). */
export async function isInDimension(
  rcon: ServerConsole,
  agent: string,
  dimension: Dimension,
): Promise<boolean> {
  const reply = await rcon.query(`execute as ${agent} at @s if dimension minecraft:${dimension}`)
  return PASSED_REPLY.test(reply)
}

export type Dimension = 'overworld' | 'the_nether' | 'the_end'

export interface Area {
  readonly x: number
  readonly z: number
  readonly dimension: Dimension
}

const ANY_HEIGHT = 'y=-64,dy=512'

/** True when `agent` stands within `radius` blocks (a square, at any height) of the area's centre. */
export async function isInArea(
  rcon: ServerConsole,
  agent: string,
  area: Area,
  radius: number,
): Promise<boolean> {
  const box = `x=${area.x - radius},z=${area.z - radius},dx=${radius * 2},dz=${radius * 2},${ANY_HEIGHT}`
  const reply = await rcon.query(`execute in minecraft:${area.dimension} if entity @a[name=${agent},${box}]`)
  return PASSED_REPLY.test(reply)
}
