// Run on a local Java 1.21.4 server: npx tsx sim/spikes/s7-shoot-check.ts
import assert from 'node:assert/strict'
import { Vec3 } from 'vec3'
import { shootSkill } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { errorMessage, offset, position, withTimeout, type Position } from '../../src/runtime/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { report } from './spike-kit.js'

const BOT = 'S7RangeCheck'
const TAG = 'lane3_s7_range_check'
const SHOOTER = position(2176.5, 310, 2048.5)
const FLOOR = position(2176, 309, 2048)
const DISTANCES = [20, 30, 40] as const
const TRIALS_PER_DISTANCE = 4
const TARGET_HEIGHT = 2
const REQUIRED_HIT_RATE = 0.7
const SETTLE_MS = 400
const CHUNK_LOAD_MS = 15_000
const ENTITY_LOAD_MS = 5_000
const FLIGHT_WAIT_MS = 8_000
const FLIGHT_POLL_MS = 100
const CRYSTAL_FIXTURE_RADIUS = 42

const CRYSTAL_FILTER = `type=minecraft:end_crystal,tag=${TAG},x=${SHOOTER.x},y=${SHOOTER.y},z=${SHOOTER.z},distance=..${CRYSTAL_FIXTURE_RADIUS}`
const CRYSTALS = `@e[${CRYSTAL_FILTER}]`
const CRYSTAL = `@e[${CRYSTAL_FILTER},limit=1]`

const coords = ({ x, y, z }: Position) => `${x} ${y} ${z}`
const loopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)

async function crystalExists(kit: CheckKit): Promise<boolean> {
  const reply = await kit.world.console.query(`execute in minecraft:overworld if entity ${CRYSTAL}`)
  if (/test passed/i.test(reply)) return true
  if (/test failed/i.test(reply)) return false
  throw new Error(`Unexpected crystal check: ${reply}`)
}

async function floorIs(kit: CheckKit, block: 'air' | 'obsidian'): Promise<boolean> {
  const reply = await kit.world.console.query(
    `execute in minecraft:overworld if block ${coords(FLOOR)} minecraft:${block}`,
  )
  if (/test passed/i.test(reply)) return true
  if (/test failed/i.test(reply)) return false
  throw new Error(`Could not check the fixture floor at ${coords(FLOOR)} for ${block}: ${reply}`)
}

async function clearFloor(kit: CheckKit): Promise<void> {
  if (await floorIs(kit, 'air')) return
  assert(await floorIs(kit, 'obsidian'), `Fixture floor at ${coords(FLOOR)} is neither air nor test obsidian`)
  const reply = await kit.world.console.query(
    `execute in minecraft:overworld run setblock ${coords(FLOOR)} air`,
  )
  assert(await floorIs(kit, 'air'), `The test floor at ${coords(FLOOR)} could not be cleared: ${reply}`)
}

async function positionBot(kit: CheckKit): Promise<void> {
  const { console: server, clock } = kit.world
  await server.query(`gamemode spectator ${BOT}`)
  await server.query(`execute in minecraft:overworld run tp ${BOT} ${coords(SHOOTER)}`)
  await clock.sleep(SETTLE_MS)
  await withTimeout(kit.handle.bot.waitForChunksToLoad(), CHUNK_LOAD_MS, 'load ranged fixture')
  // A retry can find the tagged target or floor left at this fixture by the prior attempt.
  await removeCrystal(kit)
  await clearFloor(kit)
}

async function setUp(kit: CheckKit): Promise<void> {
  const { console: server, clock } = kit.world
  const result = await server.query(`execute in minecraft:overworld run setblock ${coords(FLOOR)} obsidian`)
  assert(await floorIs(kit, 'obsidian'), `Could not establish the floor at ${coords(FLOOR)}: ${result}`)
  await server.query(`gamemode survival ${BOT}`)
  const teleport = await server.query(`execute in minecraft:overworld run tp ${BOT} ${coords(SHOOTER)}`)
  assert.match(teleport, /teleported/i)
  await server.query(`clear ${BOT}`)
  await server.query(`give ${BOT} minecraft:bow`)
  await clock.sleep(SETTLE_MS)
  await withTimeout(kit.handle.bot.waitForChunksToLoad(), CHUNK_LOAD_MS, 'load survival fixture')
  const at = kit.handle.bot.entity.position
  assert(at.distanceTo(new Vec3(SHOOTER.x, SHOOTER.y, SHOOTER.z)) < 1, `Bot settled at ${at.toString()}`)
}

async function removeCrystal(kit: CheckKit): Promise<void> {
  if (!(await crystalExists(kit))) return
  const reply = await kit.world.console.query(`execute in minecraft:overworld run kill ${CRYSTALS}`)
  assert(
    !(await crystalExists(kit)),
    `A tagged crystal remained in the ranged fixture after cleanup: ${reply}`,
  )
}

async function reachedTarget(kit: CheckKit, entityId: number): Promise<boolean> {
  const { clock } = kit.world
  const deadline = clock.now() + FLIGHT_WAIT_MS
  while (kit.handle.bot.entities[entityId]?.isValid && clock.now() < deadline) {
    await clock.sleep(FLIGHT_POLL_MS)
  }
  return !(await crystalExists(kit))
}

async function waitForCrystal(kit: CheckKit, target: Position, summonReply: string) {
  const { bot } = kit.handle
  const { clock } = kit.world
  const at = new Vec3(target.x, target.y, target.z)
  const deadline = clock.now() + ENTITY_LOAD_MS
  while (clock.now() < deadline) {
    const crystal = Object.values(bot.entities).find(
      (entity) => entity.isValid && entity.name === 'end_crystal' && entity.position.distanceTo(at) < 2,
    )
    if (crystal) return crystal
    await clock.sleep(FLIGHT_POLL_MS)
  }
  const serverPos = await kit.world.console.query(
    `execute in minecraft:overworld run data get entity ${CRYSTAL} Pos`,
  )
  const visible = Object.values(bot.entities)
    .slice(0, 8)
    .map((entity) => `${entity.name ?? '?'} @ ${entity.position.toString()}`)
  throw new Error(
    `Crystal at ${at.toString()} never entered ${bot.game.dimension} view from ${bot.entity.position.toString()}. ` +
      `Summon: ${summonReply}. Server position: ${serverPos}. Visible: ${visible.join(', ')}`,
  )
}

async function trial(kit: CheckKit, distance: number, asEntity: boolean) {
  const { console: server, clock } = kit.world
  const { bot } = kit.handle
  const target = offset(SHOOTER, distance, TARGET_HEIGHT, 0)
  await server.query(`clear ${BOT} minecraft:arrow`)
  await server.query(`give ${BOT} minecraft:arrow`)
  const summonReply = await server.query(
    `execute in minecraft:overworld run summon minecraft:end_crystal ${coords(target)} {ShowBottom:0b,Tags:["${TAG}"]}`,
  )
  try {
    assert(await crystalExists(kit), `The crystal at ${distance} blocks did not spawn: ${summonReply}`)
    const crystal = await waitForCrystal(kit, target, summonReply)
    const args = asEntity ? { entityId: crystal.id } : { position: offset(target, 0, crystal.height / 2, 0) }
    const result = await shootSkill.run({ bot, clock }, args, new AbortController().signal)
    const hit = result.ok && (await reachedTarget(kit, crystal.id))
    return { distance, target: asEntity ? 'entity' : 'position', hit, code: result.ok ? null : result.code }
  } finally {
    await removeCrystal(kit)
  }
}

async function batch(kit: CheckKit) {
  const samples = []
  for (let round = 0; round < TRIALS_PER_DISTANCE; round += 1) {
    for (const distance of DISTANCES) {
      samples.push(await trial(kit, distance, round % 2 === 0))
    }
  }
  return samples
}

async function cleanup(kit: CheckKit): Promise<void> {
  const { console: server } = kit.world
  await server.query(`gamemode spectator ${BOT}`)
  await removeCrystal(kit)
  await clearFloor(kit)
  await server.query(`clear ${BOT}`)
}

async function main() {
  const config = loadConfig(readProcessEnv())
  assert(
    config.rcon && loopback(config.rcon.host) && loopback(config.mc.host),
    'S7 needs local Minecraft and RCON',
  )
  const kit = await startCheck(BOT)
  let reserved = false
  try {
    await positionBot(kit)
    reserved = true
    await setUp(kit)
    const samples = await batch(kit)
    const hits = samples.filter((sample) => sample.hit).length
    const ok = hits / samples.length >= REQUIRED_HIT_RATE
    report('s7-shoot', { ok, hits, trials: samples.length, samples })
    if (!ok) process.exitCode = 1
  } finally {
    try {
      if (reserved) await cleanup(kit)
    } finally {
      kit.handle.bot.quit()
      await kit.world.console.close()
    }
  }
}

try {
  await main()
} catch (error) {
  report('s7-shoot', { ok: false, error: errorMessage(error) })
  process.exitCode = 1
}
