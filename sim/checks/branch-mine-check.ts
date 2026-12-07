// Live check for branch_mine: start on the surface at the recorded plains village and ask for
// 12 raw iron from a natural branch mine at y=16. Needs the server on 25565/25575.
import { errorMessage } from '../../src/runtime/index.js'
import { startCheck } from './index.js'

const VILLAGE_X = 656
const VILLAGE_Z = -304
const TARGET_Y = 16
const IRON_COUNT = 12
const SKILL_TIMEOUT_MS = 15 * 60_000

const kit = await startCheck('Miner')
const run = async (command: string) => {
  const reply = await kit.world.console.query(command)
  console.log(`${command} -> ${reply}`)
  return reply
}

try {
  await run('gamemode survival Miner')
  await run('clear Miner')
  await run('give Miner stone_pickaxe 3')
  await run('give Miner torch 16')
  await run(`forceload add ${VILLAGE_X} ${VILLAGE_Z}`)
  await run(
    `execute positioned ${VILLAGE_X} 0 ${VILLAGE_Z} positioned over motion_blocking_no_leaves run tp Miner ~ ~ ~`,
  )
  await kit.world.clock.sleep(4000)
  await run(`forceload remove ${VILLAGE_X} ${VILLAGE_Z}`)
  const start = kit.handle.bot.entity.position
  console.log(`start ${start.toString()}`)
  const watcher = setInterval(() => {
    const bot = kit.handle.bot
    console.log(
      `tick ${bot.entity.position.toString()} health=${bot.health} air=${bot.oxygenLevel} pickaxes=${bot.inventory.items().filter((item) => item.name.endsWith('_pickaxe')).length}`,
    )
  }, 5000)
  kit.handle.bot.on('death', () => {
    console.log(`death at ${kit.handle.bot.entity.position.toString()}`)
  })
  const pickaxesBefore = kit.handle.bot.inventory
    .items()
    .filter((item) => item.name.endsWith('_pickaxe'))
    .reduce((sum, item) => sum + item.count, 0)
  console.log(`pickaxes before: ${pickaxesBefore}`)
  const result = await kit.handle.executeSkill(
    'branch_mine',
    { ore: 'iron', y: TARGET_Y, count: IRON_COUNT },
    { timeoutMs: SKILL_TIMEOUT_MS },
  )
  const rawIron = kit.handle.bot.inventory
    .items()
    .filter((item) => item.name === 'raw_iron')
    .reduce((sum, item) => sum + item.count, 0)
  const pickaxes = kit.handle.bot.inventory
    .items()
    .filter((item) => item.name.endsWith('_pickaxe'))
    .reduce((sum, item) => sum + item.count, 0)
  const here = kit.handle.bot.entity.position
  console.log(
    `RESULT branch-mine-check ok=${result.ok && rawIron >= IRON_COUNT} rawIron=${rawIron} pickaxes=${pickaxes} at=${here.toString()} skill=${JSON.stringify(result)}`,
  )
  clearInterval(watcher)
} catch (err) {
  console.error(`branch-mine-check failed: ${errorMessage(err)}`)
  process.exitCode = 1
} finally {
  kit.handle.bot.quit()
  await kit.world.console.close()
}
