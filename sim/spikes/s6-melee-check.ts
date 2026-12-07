// Checks pursuit followed by sword and shield use on one isolated zombie in Java 1.21.4.
import assert from 'node:assert/strict'
import { Vec3 } from 'vec3'
import { fight } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { withTimeout } from '../../src/runtime/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { report } from './spike-kit.js'

const BOT = 'S6MeleeCheck'
const TAG = 'lane3_s6_melee_probe'
const TARGET = `@e[type=minecraft:zombie,tag=${TAG},limit=1]`
const FLOOR_MIN = new Vec3(2594, 309, 2578)
const FLOOR_LENGTH = 11
const FLOOR_WIDTH = 6
const FLOOR_MAX = FLOOR_MIN.offset(FLOOR_LENGTH - 1, 0, FLOOR_WIDTH - 1)
const START = FLOOR_MIN.offset(2, 1, 2)
const START_DISTANCE = 5
const MIN_PURSUIT_DISTANCE = 1
const MOB = START.offset(START_DISTANCE, 0, 0)
const LOAD_MS = 15_000
const ENTITY_MS = 5_000
const POLL_MS = 100

const coords = ({ x, y, z }: Vec3) => `${x} ${y} ${z}`
const isLoopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)

async function readyFloor(kit: CheckKit): Promise<void> {
  const { console: server, clock } = kit.world
  await server.query(`gamemode spectator ${BOT}`)
  await server.query(`execute in minecraft:overworld run tp ${BOT} ${coords(START)}`)
  await withTimeout(kit.handle.bot.waitForChunksToLoad(), LOAD_MS, 'load melee fixture')
  await clock.sleep(POLL_MS)
  for (let x = FLOOR_MIN.x; x <= FLOOR_MAX.x; x++) {
    for (let z = FLOOR_MIN.z; z <= FLOOR_MAX.z; z++) {
      assert.equal(kit.handle.bot.blockAt(new Vec3(x, FLOOR_MIN.y, z))?.name, 'air')
    }
  }
}

async function waitForZombie(kit: CheckKit) {
  const deadline = kit.world.clock.now() + ENTITY_MS
  while (kit.world.clock.now() < deadline) {
    const zombie = Object.values(kit.handle.bot.entities).find(
      (entity) => entity.name === 'zombie' && entity.position.distanceTo(MOB) < 1,
    )
    if (zombie) return zombie
    await kit.world.clock.sleep(POLL_MS)
  }
  throw new Error('Test zombie did not enter the bot view')
}

async function duel(kit: CheckKit): Promise<void> {
  const { console: server, clock, record } = kit.world
  const { bot } = kit.handle
  await server.query(`clear ${BOT}`)
  await server.query(`give ${BOT} iron_sword`)
  await server.query(`give ${BOT} shield`)
  await server.query(`gamemode survival ${BOT}`)
  await server.query(`execute in minecraft:overworld run tp ${BOT} ${coords(START)}`)
  await clock.sleep(500)
  const sword = bot.inventory.items().find((item) => item.name === 'iron_sword')
  const shield = bot.inventory.items().find((item) => item.name === 'shield')
  assert(sword && shield, 'Test inventory missing gear')
  await bot.equip(sword, 'hand')
  await bot.equip(shield, 'off-hand')
  const zombie = await waitForZombie(kit)
  const initialPosition = bot.entity.position.clone()
  const initialDistance = initialPosition.distanceTo(zombie.position)
  assert(initialDistance >= START_DISTANCE - 0.5, `Zombie started only ${initialDistance} blocks away`)
  const result = await fight.run(
    { bot, clock, record, onPathError: () => undefined },
    { id: zombie.id },
    new AbortController().signal,
  )
  assert(result.ok, result.ok ? undefined : `${result.code}: ${result.detail}`)
  const moved = initialPosition.distanceTo(bot.entity.position)
  assert(moved >= MIN_PURSUIT_DISTANCE, `Bot only moved ${moved} blocks during pursuit`)
  assert.equal(bot.pathfinder.goal, null, 'Pursuit goal remained set after the fight')
  report('s6-melee', { initialDistance, moved, swings: result.out.swings, took: result.took })
}

async function main(): Promise<void> {
  const config = loadConfig(readProcessEnv())
  assert(
    config.rcon && isLoopback(config.rcon.host) && isLoopback(config.mc.host),
    'Use the local test server',
  )
  const kit = await startCheck(BOT)
  const { console: server } = kit.world
  let placed = false
  let spawned = false
  try {
    await readyFloor(kit)
    const floor = await server.query(`fill ${coords(FLOOR_MIN)} ${coords(FLOOR_MAX)} stone`)
    placed = /filled/i.test(floor)
    assert(placed, floor)
    const previous = await server.query(`execute in minecraft:overworld if entity ${TARGET}`)
    assert.doesNotMatch(previous, /Test passed/i)
    const mob = await server.query(
      `summon minecraft:zombie ${coords(MOB)} {NoAI:1b,Silent:1b,PersistenceRequired:1b,Tags:["${TAG}"]}`,
    )
    spawned = /summoned/i.test(mob)
    assert(spawned, mob)
    await server.query(`item replace entity ${TARGET} armor.head with minecraft:carved_pumpkin`)
    const attribute = await server.query(`attribute ${TARGET} minecraft:knockback_resistance base set 1`)
    assert.match(attribute, /base value/i)
    await duel(kit)
  } finally {
    try {
      if (spawned) await server.query(`kill ${TARGET}`)
      if (placed) {
        await server.query(`gamemode spectator ${BOT}`)
        await server.query(`fill ${coords(FLOOR_MIN)} ${coords(FLOOR_MAX)} air`)
      }
    } finally {
      kit.handle.bot.quit()
      await server.close()
    }
  }
}

await main()
