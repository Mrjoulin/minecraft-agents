// Live check for mine_block: builds a small iron vein next to a test platform, asks the body's
// mine_block skill for six raw iron, and reports whether the inventory received them.
// Usage: npx tsx sim/checks/mining-check.ts (needs the server on 25565/25575)
import { Vec3 } from 'vec3'
import { errorMessage } from '../../src/runtime/index.js'
import { startCheck } from './index.js'

const TEST_X = 200
const TEST_Y = 70
const TEST_Z = 200
const IRON_COUNT = 6

const kit = await startCheck('Miner')
const run = async (command: string) => {
  const reply = await kit.world.console.query(command)
  console.log(`${command} -> ${reply}`)
  return reply
}

try {
  await run('gamemode survival Miner')
  await run('clear Miner')
  await run('give Miner stone_pickaxe 1')
  await run('tp Miner 199 70 199')
  await run(`fill ${TEST_X - 2} ${TEST_Y - 1} ${TEST_Z - 2} ${TEST_X + 4} ${TEST_Y - 1} ${TEST_Z + 4} stone`)
  await run(`fill ${TEST_X - 1} ${TEST_Y} ${TEST_Z - 1} ${TEST_X + 4} ${TEST_Y + 4} ${TEST_Z + 4} air`)
  // A 3x3 wall of iron ore two blocks in front of the bot, on the platform.
  await run(`fill ${TEST_X + 1} ${TEST_Y} ${TEST_Z + 1} ${TEST_X + 3} ${TEST_Y} ${TEST_Z + 3} iron_ore`)
  const target = new Vec3(TEST_X + 1, TEST_Y, TEST_Z + 1)
  const deadline = Date.now() + 10_000
  while (kit.handle.bot.blockAt(target)?.name !== 'iron_ore' && Date.now() < deadline) {
    await kit.world.clock.sleep(250)
  }
  console.log(`bot at ${kit.handle.bot.entity.position.toString()}`)
  console.log(`iron at target: ${kit.handle.bot.blockAt(target)?.name ?? 'none'}`)
  console.log(
    `findBlock: ${kit.handle.bot.findBlock({ matching: (b) => b.name === 'iron_ore', maxDistance: 16 })?.position.toString() ?? 'none'}`,
  )

  const before = kit.handle.bot.inventory
    .items()
    .filter((item) => item.name === 'raw_iron')
    .reduce((sum, item) => sum + item.count, 0)
  const result = await kit.handle.executeSkill('mine_block', { block: 'iron_ore', count: IRON_COUNT })
  const after = kit.handle.bot.inventory
    .items()
    .filter((item) => item.name === 'raw_iron')
    .reduce((sum, item) => sum + item.count, 0)
  const ok = result.ok && after - before >= IRON_COUNT
  console.log(
    `RESULT mining-check ok=${ok} skill=${JSON.stringify(result)} rawIronBefore=${before} rawIronAfter=${after}`,
  )
} catch (err) {
  console.error(`mining-check failed: ${errorMessage(err)}`)
  process.exitCode = 1
} finally {
  kit.handle.bot.quit()
  await kit.world.console.close()
}
