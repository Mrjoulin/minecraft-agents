// Local Minecraft Java 1.21.4: npx tsx sim/spikes/s10-enderman-check.ts
import assert from 'node:assert/strict'
import { Vec3 } from 'vec3'
import { createStationaryEndermanStrike, killEnderman } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { errorMessage, withTimeout } from '../../src/runtime/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { report } from './spike-kit.js'

const NAME = 'S10EnderCheck'
const DIMENSION = 'the_nether'
const TAG = 'lane3_s10_enderman_check'
const PROBE = 's10-enderman-cover'
const MIN = new Vec3(3040, 180, 3024)
const MAX = MIN.offset(10, 6, 8)
const STANCE = MIN.offset(3.5, 1, 4.5)
const TARGET = STANCE.offset(2.4, 0, 0)
const ROOF_MIN = STANCE.floored().offset(-1, 2, -1)
const ROOF_MAX = STANCE.floored().offset(1, 2, 1)
const STONE = 'smooth_stone'
const AIR = 'air'
const SWORD = 'iron_sword'
const WAIT_MS = 15_000
const DEATH_WAIT_MS = 4_000
const EQUIP_MS = 3000
const POLL_MS = 100
const POSITION_TOLERANCE = 0.1
const TARGET_TOLERANCE = 0.5
const IN_BOX = `x=${MIN.x},y=${MIN.y},z=${MIN.z},dx=${MAX.x - MIN.x},dy=${MAX.y - MIN.y},dz=${MAX.z - MIN.z}`
const ENDERMAN = `@e[type=minecraft:enderman,tag=${TAG},${IN_BOX}]`
const NON_PLAYERS = `@e[type=!minecraft:player,${IN_BOX}]`
const CELLS = Array.from({ length: MAX.x - MIN.x + 1 }, (_, x) =>
  Array.from({ length: MAX.y - MIN.y + 1 }, (_, y) =>
    Array.from({ length: MAX.z - MIN.z + 1 }, (_, z) => MIN.offset(x, y, z)),
  ).flat(),
).flat()

const coordinates = ({ x, y, z }: Vec3) => `${x} ${y} ${z}`
const loopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)
const query = (kit: CheckKit, command: string) =>
  kit.world.console.query(`execute in minecraft:${DIMENSION} run ${command}`)

async function entityCount(kit: CheckKit, selector: string): Promise<number> {
  const reply = await query(kit, `execute if entity ${selector}`)
  if (/test failed/i.test(reply)) return 0
  const count = /test passed,? count:\s*(\d+)/i.exec(reply)?.[1]
  assert(count, `Unexpected entity count for fixture: ${reply}`)
  return Number(count)
}

async function waitFor(kit: CheckKit, ready: () => boolean, label: string): Promise<void> {
  const { clock } = kit.world
  const deadline = clock.now() + WAIT_MS
  while (!ready()) {
    assert(clock.now() < deadline, `Timed out waiting for ${label}`)
    await clock.sleep(POLL_MS)
  }
}

function plotIsAir(kit: CheckKit): boolean {
  return CELLS.every((cell) => kit.handle.bot.blockAt(cell, false)?.name === AIR)
}

async function reservePlot(kit: CheckKit): Promise<void> {
  const { bot } = kit.handle
  await query(kit, `gamemode spectator ${NAME}`)
  assert.match(await query(kit, `tp ${NAME} ${coordinates(STANCE)}`), /teleported/i)
  await waitFor(
    kit,
    () =>
      bot.game.dimension === DIMENSION &&
      bot.entity.position.distanceTo(STANCE) <= POSITION_TOLERANCE &&
      CELLS.every((cell) => !!bot.blockAt(cell, false)),
    'Nether fixture chunks',
  )
  assert(plotIsAir(kit), `Fixture already has blocks at ${coordinates(MIN)} to ${coordinates(MAX)}`)
  assert.equal(await entityCount(kit, NON_PLAYERS), 0, 'Fixture contained a pre-existing non-player entity')
}

async function buildPlot(kit: CheckKit): Promise<void> {
  const { bot } = kit.handle
  assert.match(
    await query(kit, `fill ${coordinates(MIN)} ${coordinates(MAX)} minecraft:${STONE} hollow`),
    /filled/i,
  )
  assert.match(
    await query(
      kit,
      `fill ${coordinates(ROOF_MIN)} ${coordinates(ROOF_MAX)} minecraft:${STONE} replace minecraft:air`,
    ),
    /filled 9 block(?:\(s\)|s)?$/i,
  )
  await query(kit, `gamemode survival ${NAME}`)
  assert.match(await query(kit, `tp ${NAME} ${coordinates(STANCE)}`), /teleported/i)
  bot.physicsEnabled = true
  await waitFor(
    kit,
    () =>
      bot.game.gameMode === 'survival' &&
      bot.entity.onGround &&
      bot.entity.position.distanceTo(STANCE) <= POSITION_TOLERANCE,
    'covered survival stance',
  )
  await query(kit, `give ${NAME} minecraft:${SWORD}`)
  const sword = () => bot.inventory.items().find((item) => item.name === SWORD)
  await waitFor(kit, () => sword() !== undefined, 'fixture sword')
  const item = sword()
  assert(item, 'Fixture sword disappeared')
  await withTimeout(bot.equip(item, 'hand'), EQUIP_MS, 'equip fixture sword')
}

async function spawnEnderman(kit: CheckKit) {
  const { bot } = kit.handle
  const nbt = `{NoAI:1b,NoGravity:1b,PersistenceRequired:1b,Tags:["${TAG}"]}`
  assert.match(await query(kit, `summon minecraft:enderman ${coordinates(TARGET)} ${nbt}`), /summoned/i)
  assert.equal(await entityCount(kit, ENDERMAN), 1)
  const exact = ENDERMAN.replace(']', ',limit=1]')
  assert.match(
    await query(kit, `attribute ${exact} minecraft:knockback_resistance base set 1`),
    /set to 1(?:\.0)?/i,
  )
  const target = () =>
    Object.values(bot.entities).find(
      (entity) =>
        entity.isValid &&
        entity.name === 'enderman' &&
        entity.position.distanceTo(TARGET) <= TARGET_TOLERANCE,
    )
  await waitFor(kit, () => target() !== undefined, 'the selected enderman in view')
  const entity = target()
  assert(entity, 'Selected enderman disappeared before the probe')
  return entity
}

async function remainingEnderman(kit: CheckKit): Promise<number> {
  const { clock } = kit.world
  const deadline = clock.now() + DEATH_WAIT_MS
  let remaining = await entityCount(kit, ENDERMAN)
  while (remaining > 0 && clock.now() < deadline) {
    await clock.sleep(POLL_MS)
    remaining = await entityCount(kit, ENDERMAN)
  }
  return remaining
}

async function checkDefeat(kit: CheckKit) {
  const { bot } = kit.handle
  const { clock } = kit.world
  const target = await spawnEnderman(kit)
  const initial = bot.entity.position.clone()
  const strikeOnce = createStationaryEndermanStrike(bot)
  let swings = 0
  const ctx = {
    bot,
    clock,
    strike: async (...args: Parameters<typeof strikeOnce>) => {
      const swing = await strikeOnce(...args)
      if (swing.ok) swings += 1
      return swing
    },
  }
  assert.deepEqual(killEnderman.preconditions(ctx, { endermanId: target.id }), [])
  const result = await killEnderman.run(ctx, { endermanId: target.id }, new AbortController().signal)
  const taggedAfter = await remainingEnderman(kit)
  assert(
    result.ok,
    `${JSON.stringify(result)}. Sword swings: ${swings}; tagged enderman count: ${taggedAfter}`,
  )
  assert.equal(result.out.endermanId, target.id)
  assert.equal(taggedAfter, 0, 'Selected tagged enderman remained on the server')
  assert(swings > 0, 'The fixture needs real sword attacks')
  assert(
    bot.entity.position.distanceTo(initial) <= POSITION_TOLERANCE,
    'Bot did not stay at the original stance',
  )
  return {
    swings,
    taggedBefore: 1,
    taggedAfter,
    took: result.took,
    stance: initial,
    deathPosition: result.out.position,
    fixture: 'stationary enderman',
  }
}

async function cleanPlot(kit: CheckKit): Promise<void> {
  await query(kit, `gamemode spectator ${NAME}`)
  if ((await entityCount(kit, ENDERMAN)) > 0) await query(kit, `kill ${ENDERMAN}`)
  assert.equal(await remainingEnderman(kit), 0, 'Tagged fixture enderman remained during cleanup')
  for (const type of ['item', 'experience_orb']) await query(kit, `kill @e[type=minecraft:${type},${IN_BOX}]`)
  await query(kit, `clear ${NAME} minecraft:${SWORD}`)
  await query(kit, `fill ${coordinates(MIN)} ${coordinates(MAX)} minecraft:air replace minecraft:${STONE}`)
  await waitFor(kit, () => plotIsAir(kit), 'restored air in the fixture volume')
}

type Origin = {
  readonly mode: CheckKit['handle']['bot']['game']['gameMode']
  readonly dimension: CheckKit['handle']['bot']['game']['dimension']
  readonly position: Vec3
  readonly physics: boolean
}

async function closeProbe(kit: CheckKit, origin: Origin, moved: boolean): Promise<void> {
  const { bot } = kit.handle
  const { console: server } = kit.world
  try {
    if (moved) {
      await server.query(
        `execute in minecraft:${origin.dimension} run tp ${NAME} ${coordinates(origin.position)}`,
      )
      await server.query(`gamemode ${origin.mode} ${NAME}`)
    }
  } finally {
    bot.physicsEnabled = origin.physics
    bot.quit()
    await server.close()
  }
}

async function runProbe() {
  const config = loadConfig(readProcessEnv())
  assert(
    config.rcon && loopback(config.rcon.host) && loopback(config.mc.host),
    'This probe requires local Minecraft and RCON',
  )
  assert.equal(config.mc.version, '1.21.4')
  const kit = await startCheck(NAME)
  const { bot } = kit.handle
  const { console: server } = kit.world
  const origin = {
    position: bot.entity.position.clone(),
    dimension: bot.game.dimension,
    mode: bot.game.gameMode,
    physics: bot.physicsEnabled,
  }
  let moved = false
  let reserved = false
  try {
    assert.match(
      await server.query('list'),
      new RegExp(`^There are 1 of a max of \\d+ players online:\\s*${NAME}\\s*$`, 'i'),
      'Run with only the dedicated probe bot connected',
    )
    assert.match(await server.query('difficulty'), /\bnormal\b/i, 'This probe requires Normal difficulty')
    assert(
      bot.inventory.slots.every((item) => item?.name !== SWORD),
      'Probe account already carries an iron sword',
    )
    assert(bot.inventory.emptySlotCount() >= 1, 'Probe account needs a free inventory slot')
    moved = true
    bot.physicsEnabled = false
    await reservePlot(kit)
    reserved = true
    await buildPlot(kit)
    return await checkDefeat(kit)
  } finally {
    try {
      if (reserved) await cleanPlot(kit)
    } finally {
      await closeProbe(kit, origin, moved)
    }
  }
}

try {
  report(PROBE, { ok: true, ...(await runProbe()) })
} catch (error) {
  report(PROBE, { ok: false, error: errorMessage(error) })
  process.exitCode = 1
}
