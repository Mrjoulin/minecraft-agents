// Helpers for the S0 spikes: put the test bot somewhere quiet and read the game state over RCON.
import { startCheck, type CheckKit } from '../checks/index.js'
import { withTimeout } from '../../src/runtime/index.js'

/** A quiet test area far from the demo camp. */
export const TEST_AREA = Object.freeze({ x: -620, z: -620 })

export async function startSpike(name = 'Tester'): Promise<CheckKit> {
  const kit = await startCheck(name)
  if (!kit.config.rcon) throw new Error('Spikes need RCON; run scripts/configure-server.sh')
  return kit
}

/** Teleports the bot onto the ground at (x, z) in the given dimension and clears its inventory. */
export async function placeBot(kit: CheckKit, x: number, z: number, dimension = 'minecraft:overworld') {
  const name = kit.handle.bot.username
  await kit.world.console.query(`clear ${name}`)
  await kit.world.console.query(
    `execute in ${dimension} positioned ${x} 0 ${z} positioned over motion_blocking_no_leaves run tp ${name} ~ ~ ~`,
  )
  await kit.world.clock.sleep(2500)
}

const LAND_TIMEOUT_MS = 20000
const SETTLE_MS = 3000

/** Drops the bot into the End at (x, z) with slow falling, waits until it stands, and removes the dragon. */
export async function landInEnd(kit: CheckKit, x = 40, z = 0) {
  const { bot } = kit.handle
  await kit.world.console.query(`clear ${bot.username}`)
  await kit.world.console.query(`effect give ${bot.username} slow_falling 60 0 true`)
  await kit.world.console.query(`execute in minecraft:the_end run tp ${bot.username} ${x} 100 ${z}`)
  await withTimeout(
    (async () => {
      while (!bot.game.dimension.endsWith('the_end') || !bot.entity.onGround) await kit.world.clock.sleep(250)
    })(),
    LAND_TIMEOUT_MS,
    'land in the End',
  )
  await kit.world.clock.sleep(SETTLE_MS)
  await kit.world.console.query('kill @e[type=ender_dragon]')
}

export async function give(kit: CheckKit, item: string, count = 1) {
  await kit.world.console.query(`give ${kit.handle.bot.username} ${item} ${count}`)
}

/** Number of entities matching a selector, e.g. `@e[type=end_crystal]`, optionally counted from another entity. */
export async function countEntities(kit: CheckKit, selector: string, from?: string): Promise<number> {
  const at = from ? `at ${from} ` : ''
  const reply = await kit.world.console.query(`execute ${at}if entity ${selector}`)
  const match = /count: (\d+)/.exec(reply)
  return match ? Number(match[1]) : 0
}

/** Reads a numeric NBT value, e.g. Health of the nearest dragon; null when there is no such entity. */
export async function readNumber(kit: CheckKit, selector: string, path: string): Promise<number | null> {
  const reply = await kit.world.console.query(`data get entity ${selector} ${path}`)
  const match = /: (-?[\d.]+)[a-z]?$/.exec(reply.trim())
  return match ? Number(match[1]) : null
}

export function report(spike: string, result: Record<string, unknown>) {
  console.log(`RESULT ${spike} ${JSON.stringify(result)}`)
}
