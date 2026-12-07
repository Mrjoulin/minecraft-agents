// Live check for pillar_up and bridge: builds a small platform, climbs two blocks and bridges two
// blocks east. Needs the server on 25565/25575.
import { errorMessage } from '../../src/runtime/index.js'
import { startCheck } from './index.js'

const X = 200
const Y = 70
const Z = 200

const kit = await startCheck('Builder')
const run = (command: string) => kit.world.console.query(command)

try {
  await run('gamemode survival Builder')
  await run('clear Builder')
  await run('give Builder dirt 64')
  await run(`fill ${X - 3} ${Y - 1} ${Z - 3} ${X + 3} ${Y - 1} ${Z + 3} stone`)
  await run(`fill ${X - 2} ${Y} ${Z - 2} ${X + 2} ${Y + 5} ${Z + 2} air`)
  await run(`tp Builder ${X} ${Y} ${Z}`)
  await kit.world.clock.sleep(1500)
  const start = kit.handle.bot.entity.position.clone()

  const pillar = await kit.handle.executeSkill('pillar_up', { blocks: 2 }, { timeoutMs: 60_000 })
  const afterPillar = kit.handle.bot.entity.position.clone()
  const climbed = afterPillar.y - start.y
  console.log(`pillar ok=${pillar.ok} climbed=${climbed.toFixed(1)} ${JSON.stringify(pillar)}`)

  const bridge = await kit.handle.executeSkill(
    'bridge',
    { direction: 'east', lengthBlocks: 2 },
    { timeoutMs: 60_000 },
  )
  const afterBridge = kit.handle.bot.entity.position
  const advanced = afterBridge.x - afterPillar.x
  const ok = pillar.ok && climbed >= 1.5 && bridge.ok && advanced >= 1
  console.log(
    `RESULT pillar-bridge-check ok=${ok} climbed=${climbed.toFixed(1)} advanced=${advanced.toFixed(1)} bridge=${JSON.stringify(bridge)}`,
  )
} catch (err) {
  console.error(`pillar-bridge-check failed: ${errorMessage(err)}`)
  process.exitCode = 1
} finally {
  kit.handle.bot.quit()
  await kit.world.console.close()
}
