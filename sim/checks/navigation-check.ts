// Live check for long travel: explore east, then return to the start point. Argument is the
// one-way distance in blocks (default 1000). Needs the server on 25565/25575.
// Usage: npx tsx sim/checks/navigation-check.ts [distance]
import { errorMessage } from '../../src/runtime/index.js'
import { startCheck } from './index.js'

const DISTANCE = Number(process.argv[2] ?? 1000)
const VILLAGE_X = 656
const VILLAGE_Z = -304
const SKILL_TIMEOUT_MS = 20 * 60_000
const ARRIVAL_RADIUS = 8

const kit = await startCheck('Scout')
const run = (command: string) => kit.world.console.query(command)

try {
  await run('gamemode survival Scout')
  await run('clear Scout')
  await run(`forceload add ${VILLAGE_X} ${VILLAGE_Z}`)
  await run(
    `execute positioned ${VILLAGE_X} 0 ${VILLAGE_Z} positioned over motion_blocking_no_leaves run tp Scout ~ ~ ~`,
  )
  await kit.world.clock.sleep(3000)
  await run(`forceload remove ${VILLAGE_X} ${VILLAGE_Z}`)
  const start = kit.handle.bot.entity.position.clone()
  console.log(`start ${start.toString()} distance=${DISTANCE}`)

  const started = Date.now()
  const explored = await kit.handle.executeSkill(
    'go_to',
    { position: { x: start.x + DISTANCE, y: start.y, z: start.z }, range: 4 },
    { timeoutMs: SKILL_TIMEOUT_MS },
  )
  const afterExplore = kit.handle.bot.entity.position.clone()
  console.log(
    `explore ok=${explored.ok} at=${afterExplore.toString()} ms=${Date.now() - started} ${JSON.stringify(explored)}`,
  )
  const returned = await kit.handle.executeSkill(
    'return_to',
    { x: start.x, y: start.y, z: start.z },
    { timeoutMs: SKILL_TIMEOUT_MS },
  )
  const end = kit.handle.bot.entity.position
  const distanceFromStart = Math.hypot(end.x - start.x, end.z - start.z)
  const ok = explored.ok && returned.ok && distanceFromStart <= ARRIVAL_RADIUS
  console.log(
    `RESULT navigation-check ok=${ok} distance=${DISTANCE} fromStart=${distanceFromStart.toFixed(1)} ms=${Date.now() - started} return=${JSON.stringify(returned)}`,
  )
} catch (err) {
  console.error(`navigation-check failed: ${errorMessage(err)}`)
  process.exitCode = 1
} finally {
  kit.handle.bot.quit()
  await kit.world.console.close()
}
