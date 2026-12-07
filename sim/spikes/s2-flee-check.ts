// Checks movement to supported ground and separation from a threat on Java 1.21.4.
import assert from 'node:assert/strict'
import { Vec3 } from 'vec3'
import { fleeSkill } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { withTimeout } from '../../src/runtime/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { report } from './spike-kit.js'

const NAME = 'S2FleeCheck'
const MIN = new Vec3(2744, 309, 2594)
const MAX = MIN.offset(12, 0, 2)
const START = MIN.offset(8.5, 1, 1.5)
const THREAT = START.offset(2, 0, 0)
const LOAD_MS = 15_000
const SETTLE_MS = 500

const coords = ({ x, y, z }: Vec3) => `${x} ${y} ${z}`
const loopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)

async function reserve(kit: CheckKit): Promise<void> {
  const { console: server, clock } = kit.world
  await server.query(`gamemode spectator ${NAME}`)
  await server.query(`execute in minecraft:overworld run tp ${NAME} ${coords(START)}`)
  await withTimeout(kit.handle.bot.waitForChunksToLoad(), LOAD_MS, 'load refuge fixture')
  await clock.sleep(SETTLE_MS)
  for (let x = MIN.x; x <= MAX.x; x++) {
    for (let z = MIN.z; z <= MAX.z; z++) {
      assert.equal(kit.handle.bot.blockAt(new Vec3(x, MIN.y, z))?.name, 'air')
    }
  }
}

async function main(): Promise<void> {
  const config = loadConfig(readProcessEnv())
  assert(config.rcon && loopback(config.rcon.host) && loopback(config.mc.host), 'Use the local test server')
  const kit = await startCheck(NAME)
  const { console: server, clock, record } = kit.world
  const { bot } = kit.handle
  let placed = false
  try {
    await reserve(kit)
    const floor = await server.query(`fill ${coords(MIN)} ${coords(MAX)} stone`)
    placed = /filled/i.test(floor)
    assert(placed, floor)
    await server.query(`gamemode survival ${NAME}`)
    await server.query(`tp ${NAME} ${coords(START)}`)
    await clock.sleep(SETTLE_MS)
    assert(bot.entity.position.distanceTo(START) < 1, 'Bot did not settle on the fixture')
    const result = await fleeSkill.run(
      { bot, clock, record, onPathError: () => undefined },
      { from: THREAT },
      new AbortController().signal,
    )
    assert(result.ok, result.ok ? undefined : `${result.code}: ${result.detail}`)
    const actual = bot.entity.position
    assert(actual.distanceTo(THREAT) >= START.distanceTo(THREAT) + 2, 'The bot remained close to the threat')
    assert.equal(bot.blockAt(actual.floored().offset(0, -1, 0))?.name, 'stone')
    report('s2-flee', { from: coords(START), to: coords(actual), took: result.took })
  } finally {
    try {
      await server.query(`gamemode spectator ${NAME}`)
      if (placed) await server.query(`fill ${coords(MIN)} ${coords(MAX)} air`)
    } finally {
      bot.quit()
      await server.close()
    }
  }
}

await main()
