// Live check for hunt and shear: summons a cow and a sheep on the test platform, kills the
// cow and shears the sheep. Needs the server on 25565/25575.
import { errorMessage } from '../../src/runtime/index.js'
import { startCheck } from './index.js'

const X = 200
const Y = 70
const Z = 200

const kit = await startCheck('Cook')
const run = (command: string) => kit.world.console.query(command)

try {
  await run('gamemode survival Cook')
  await run('clear Cook')
  await run('give Cook shears 1')
  await run(`fill ${X - 4} ${Y - 1} ${Z - 4} ${X + 8} ${Y - 1} ${Z + 4} grass_block`)
  await run(`fill ${X - 3} ${Y} ${Z - 3} ${X + 7} ${Y + 4} ${Z + 3} air`)
  await run(`tp Cook ${X} ${Y} ${Z}`)
  await run(`summon cow ${X + 4} ${Y} ${Z}`)
  await run(`summon sheep ${X + 6} ${Y} ${Z}`)
  await kit.world.clock.sleep(2000)

  const hunted = await kit.handle.executeSkill('hunt', { animal: 'cow', count: 1 }, { timeoutMs: 90_000 })
  const meat = kit.handle.bot.inventory
    .items()
    .filter((item) => item.name === 'beef' || item.name === 'leather')
    .reduce((sum, item) => sum + item.count, 0)
  console.log(`hunt ok=${hunted.ok} meat=${meat} ${JSON.stringify(hunted)}`)

  const sheared = await kit.handle.executeSkill('shear', { count: 1 }, { timeoutMs: 60_000 })
  const wool = kit.handle.bot.inventory
    .items()
    .filter((item) => item.name.endsWith('_wool'))
    .reduce((sum, item) => sum + item.count, 0)
  console.log(`shear ok=${sheared.ok} wool=${wool} ${JSON.stringify(sheared)}`)

  const ok = hunted.ok && meat >= 1 && sheared.ok && wool >= 1
  console.log(`RESULT food-check ok=${ok} meat=${meat} wool=${wool}`)
} catch (err) {
  console.error(`food-check failed: ${errorMessage(err)}`)
  process.exitCode = 1
} finally {
  kit.handle.bot.quit()
  await kit.world.console.close()
}
