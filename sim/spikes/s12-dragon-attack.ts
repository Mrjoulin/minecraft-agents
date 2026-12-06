// Checks one ordinary sword attack against a separately tagged Overworld test dragon.
import assert from 'node:assert/strict'
import { Vec3 } from 'vec3'
import { createDragonAttackSkill, readDragonPhase } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { failed, succeeded } from '../../src/contracts/index.js'
import { distance, errorMessage, position, withTimeout, type Position } from '../../src/runtime/index.js'
import type { CheckKit } from '../checks/index.js'
import { give, report, startSpike } from './spike-kit.js'

const BOT = 'S12AttackCheck'
const TAG = 'lane3_s12_dragon_attack_probe'
const DRAGON = `@e[type=minecraft:ender_dragon,tag=${TAG},limit=1]`
const OVERWORLD = 'execute in minecraft:overworld'
const START = position(2564.5, 302, 2436.5)
const TARGET = position(2568.5, 303, 2436.5)
const FLOOR_MIN = position(2562, 301, 2434)
const FLOOR_MAX = position(2566, 301, 2438)
const ROOM_MIN = position(2556, 298, 2426)
const ROOM_MAX = position(2580, 317, 2447)
const SWORD = 'netherite_sword'
const PROTECTION_SECONDS = 30
const RESISTANCE_LEVEL = 4
const SEARCHING = 6
const POLL_MS = 50
const SPAWN_WAIT_MS = 5_000
const LAND_SETTLE_MS = 500
const CHUNK_LOAD_MS = 15_000
const EQUIP_TIMEOUT_MS = 3_000
const START_TOLERANCE = 1
const TARGET_TOLERANCE = 2

const coords = ({ x, y, z }: Position) => `${x} ${y} ${z}`
const loopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)

async function reservePlot(kit: CheckKit): Promise<void> {
  const { console: server, clock } = kit.world
  assert.match(await server.query('difficulty'), /\bnormal\b/i, 'This probe requires Normal difficulty')
  await server.query(`gamemode spectator ${BOT}`)
  await server.query(`${OVERWORLD} run tp ${BOT} ${coords(START)}`)
  await clock.sleep(LAND_SETTLE_MS)
  await withTimeout(kit.handle.bot.waitForChunksToLoad(), CHUNK_LOAD_MS, 'load dragon probe chunks')
  assert.match(
    await server.query(`${OVERWORLD} if entity ${DRAGON}`),
    /Test failed/i,
    'Probe tag is already in use',
  )
  for (let x = ROOM_MIN.x; x <= ROOM_MAX.x; x++) {
    for (let y = ROOM_MIN.y; y <= ROOM_MAX.y; y++) {
      for (let z = ROOM_MIN.z; z <= ROOM_MAX.z; z++) {
        assert.equal(
          kit.handle.bot.blockAt(new Vec3(x, y, z))?.name,
          'air',
          `Probe area is not empty at ${x} ${y} ${z}`,
        )
      }
    }
  }
  const localDragon = Object.values(kit.handle.bot.entities).some(
    (entity) =>
      entity.name === 'ender_dragon' && distance(entity.position, TARGET) <= ROOM_MAX.x - ROOM_MIN.x,
  )
  assert(!localDragon, 'Another dragon is already in the probe area')
}

async function prepareBot(kit: CheckKit): Promise<void> {
  const { console: server, clock } = kit.world
  assert.match(
    await server.query(`${OVERWORLD} run fill ${coords(FLOOR_MIN)} ${coords(FLOOR_MAX)} obsidian`),
    /filled/i,
  )
  await server.query(`clear ${BOT}`)
  await server.query(`gamemode survival ${BOT}`)
  await server.query(`${OVERWORLD} run tp ${BOT} ${coords(START)}`)
  await server.query(`effect give ${BOT} minecraft:resistance ${PROTECTION_SECONDS} ${RESISTANCE_LEVEL} true`)
  await give(kit, SWORD)
  await clock.sleep(LAND_SETTLE_MS)
  const { bot } = kit.handle
  assert(
    distance(bot.entity.position, START) <= START_TOLERANCE,
    `Bot did not settle on the platform: ${coords(bot.entity.position)}`,
  )
  const sword = bot.inventory.items().find((item) => item.name === SWORD)
  assert(sword, 'Probe sword was not received')
  await withTimeout(bot.equip(sword, 'hand'), EQUIP_TIMEOUT_MS, 'equip probe sword')
}

async function findProbeDragon(kit: CheckKit): Promise<number> {
  const { clock } = kit.world
  const { bot } = kit.handle
  const deadline = clock.now() + SPAWN_WAIT_MS
  while (clock.now() < deadline) {
    const dragon = Object.values(bot.entities).find(
      (entity) => entity.name === 'ender_dragon' && distance(entity.position, TARGET) <= TARGET_TOLERANCE,
    )
    if (dragon && readDragonPhase(bot, dragon.id)?.phase === 'searching') return dragon.id
    await clock.sleep(POLL_MS)
  }
  throw new Error('Client did not observe the probe dragon in the searching phase')
}

async function checkMelee(kit: CheckKit) {
  const { bot } = kit.handle
  const { clock } = kit.world
  const dragonId = await findProbeDragon(kit)
  const skill = createDragonAttackSkill({
    async strike(target, signal, canRelease) {
      signal.throwIfAborted()
      await bot.lookAt(target.position.offset(0, 1, 0), true)
      signal.throwIfAborted()
      if (!canRelease()) return failed('DANGER', 'The probe stance changed before release', 0)
      assert.equal(bot.heldItem?.name, SWORD)
      bot.attack(target)
      return succeeded(undefined, 0)
    },
    shoot: () => Promise.resolve(failed('INTERNAL', 'Probe did not select a melee attack', 0)),
  })
  const result = await skill.run({ bot, clock }, { dragonId }, new AbortController().signal)
  if (!result.ok) throw new Error(`${result.code}: ${result.detail}`)
  assert.equal(result.out.mode, 'melee')
  assert.equal(result.out.damageObserved, true)
  return result.out
}

async function cleanPlot(kit: CheckKit, removeDragon: boolean): Promise<void> {
  const { console: server } = kit.world
  await server.query(`gamemode spectator ${BOT}`)
  if (removeDragon) await server.query(`${OVERWORLD} run kill ${DRAGON}`)
  await server.query(`${OVERWORLD} run fill ${coords(FLOOR_MIN)} ${coords(FLOOR_MAX)} air`)
  await server.query(`clear ${BOT}`)
  await server.query(`effect clear ${BOT} minecraft:resistance`)
}

async function main() {
  const config = loadConfig(readProcessEnv())
  assert(
    config.rcon && loopback(config.rcon.host) && loopback(config.mc.host),
    'This probe requires local Minecraft and RCON',
  )
  const kit = await startSpike(BOT)
  let reserved = false
  let spawned = false
  try {
    await reservePlot(kit)
    reserved = true
    await prepareBot(kit)
    const nbt = `{NoAI:1b,Silent:1b,Tags:["${TAG}"],DragonPhase:${SEARCHING}}`
    const summon = await kit.world.console.query(
      `${OVERWORLD} run summon minecraft:ender_dragon ${coords(TARGET)} ${nbt}`,
    )
    spawned = /summoned/i.test(summon)
    assert(spawned, summon)
    return await checkMelee(kit)
  } finally {
    try {
      if (reserved) await cleanPlot(kit, spawned)
    } finally {
      kit.handle.bot.quit()
      await kit.world.console.close()
    }
  }
}

try {
  report('s12-dragon-attack', { ok: true, ...(await main()) })
} catch (error) {
  report('s12-dragon-attack', { ok: false, error: errorMessage(error) })
  process.exitCode = 1
}
