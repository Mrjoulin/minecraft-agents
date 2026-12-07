// One in-game barter on the local Java server. This is a skill probe, not a Nether checkpoint run.
// Pass --approach to exercise the barter skill's own walk from outside interaction range.
import assert from 'node:assert/strict'
import { Vec3 } from 'vec3'
import { barter } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { distance, errorMessage, position, withTimeout, type Position } from '../../src/runtime/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { report } from './spike-kit.js'

const NAME = 'S10BarterCheck'
const TAG = 'lane3_s10_barter_2176'
const MIN = position(2177, 310, 2049)
const MAX = position(2185, 313, 2057)
const START = position(2180.5, 311, 2053.5)
const PIGLIN_START = position(2182.5, 311, 2053.5)
const FAR_PIGLIN_START = position(2184.5, 311, 2055.5)
const GOLD = 'gold_ingot'
const HELMET = 'golden_helmet'
const SETTLE_MS = 500
const CHUNK_TIMEOUT_MS = 15_000
const EQUIP_TIMEOUT_MS = 3_000
const PIGLIN_WAIT_MS = 2_000
const POLL_MS = 50
const SPAWN_RADIUS = 2
const START_POSITION_TOLERANCE = 1
const APPROACH_TRIGGER = 2.5
const APPROACH_RANGE = 1
const APPROACH_TIMEOUT_MS = 2_000
const TRADE_RANGE = 3
const IN_BOX = `x=${MIN.x},y=${MIN.y},z=${MIN.z},dx=${MAX.x - MIN.x},dy=${MAX.y - MIN.y},dz=${MAX.z - MIN.z}`

const coords = ({ x, y, z }: Position) => `${x} ${y} ${z}`
const loopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)

async function reservePlot(kit: CheckKit): Promise<void> {
  const { console: server, clock } = kit.world
  assert.match(await server.query('difficulty'), /\bnormal\b/i, 'This probe requires Normal difficulty')
  await server.query(`gamemode spectator ${NAME}`)
  await server.query(`execute in minecraft:overworld run tp ${NAME} ${coords(START)}`)
  await clock.sleep(SETTLE_MS)
  await withTimeout(kit.handle.bot.waitForChunksToLoad(), CHUNK_TIMEOUT_MS, 'load barter fixture chunk')
  for (let x = MIN.x; x <= MAX.x; x++) {
    for (let y = MIN.y; y <= MAX.y; y++) {
      for (let z = MIN.z; z <= MAX.z; z++) {
        assert.equal(
          kit.handle.bot.blockAt(new Vec3(x, y, z))?.name,
          'air',
          `Barter fixture occupied at ${x} ${y} ${z}`,
        )
      }
    }
  }
}

async function populatePlot(kit: CheckKit, piglinStart: Position): Promise<void> {
  const { console: server, clock } = kit.world
  const { bot } = kit.handle
  // Contain the test piglin and any loot without changing the existing terrain or world rules.
  assert.match(await server.query(`fill ${coords(MIN)} ${coords(MAX)} stone hollow`), /filled/i)
  await server.query(`clear ${NAME}`)
  await server.query(`gamemode survival ${NAME}`)
  await server.query(`tp ${NAME} ${coords(START)}`)
  await server.query(`give ${NAME} ${HELMET}`)
  await server.query(`give ${NAME} ${GOLD}`)
  await clock.sleep(SETTLE_MS)
  assert(
    distance(bot.entity.position, START) <= START_POSITION_TOLERANCE,
    `Bot did not settle on the test floor at ${coords(START)}. Actual: ${coords(bot.entity.position)}`,
  )
  const helmet = bot.inventory.items().find((item) => item.name === HELMET)
  assert(helmet, 'Test helmet was not received')
  await withTimeout(bot.equip(helmet, 'head'), EQUIP_TIMEOUT_MS, 'equip test helmet')
  const tags = `{IsBaby:0b,IsImmuneToZombification:1b,PersistenceRequired:1b,CanPickUpLoot:1b,Tags:["${TAG}"]}`
  assert.match(await server.query(`summon minecraft:piglin ${coords(piglinStart)} ${tags}`), /summoned/i)
}

function carried(kit: CheckKit): Map<string, number> {
  const counts = new Map<string, number>()
  for (const { name, count } of kit.handle.bot.inventory.items()) {
    counts.set(name, (counts.get(name) ?? 0) + count)
  }
  return counts
}

async function findPiglin(kit: CheckKit, piglinStart: Position): Promise<number> {
  const { clock } = kit.world
  const until = clock.now() + PIGLIN_WAIT_MS
  while (clock.now() < until) {
    const piglin = Object.values(kit.handle.bot.entities).find(
      (entity) => entity.name === 'piglin' && distance(entity.position, piglinStart) <= SPAWN_RADIUS,
    )
    if (piglin) return piglin.id
    await clock.sleep(POLL_MS)
  }
  throw new Error('Bot did not see the tagged fixture piglin')
}

function piglinState(kit: CheckKit, piglinId: number) {
  const { bot } = kit.handle
  const piglin = bot.entities[piglinId]
  const babyIndex = bot.registry.entitiesByName.piglin?.metadataKeys?.indexOf('baby') ?? -1
  return {
    piglinId,
    botPosition: coords(bot.entity.position),
    piglinPosition: piglin ? coords(piglin.position) : null,
    distance: piglin ? distance(bot.entity.position, piglin.position) : null,
    name: piglin?.name ?? null,
    valid: piglin?.isValid ?? false,
    babyIndex,
    babyMetadata: piglin?.metadata[babyIndex] ?? null,
  }
}

async function approachPiglin(kit: CheckKit, piglinId: number): Promise<void> {
  const { bot, body } = kit.handle
  const piglin = bot.entities[piglinId]
  assert(piglin?.isValid, `Fixture piglin disappeared: ${JSON.stringify(piglinState(kit, piglinId))}`)
  if (distance(bot.entity.position, piglin.position) <= APPROACH_TRIGGER) return
  const reached = await body.goNear(piglin.position, APPROACH_RANGE, APPROACH_TIMEOUT_MS)
  assert(reached, `Could not approach fixture piglin: ${JSON.stringify(piglinState(kit, piglinId))}`)
}

async function checkTrade(kit: CheckKit, piglinStart: Position, distant: boolean) {
  const { clock } = kit.world
  const { bot } = kit.handle
  const piglinId = await findPiglin(kit, piglinStart)
  if (!distant) await approachPiglin(kit, piglinId)
  const targetBefore = piglinState(kit, piglinId)
  if (distant) {
    assert((targetBefore.distance ?? 0) > TRADE_RANGE, 'Fixture piglin started within interaction range')
  }
  const before = carried(kit)
  assert.equal(before.get(GOLD), 1)
  const signal = new AbortController().signal
  let approachReached = false
  const onGoalReached = () => {
    approachReached ||= carried(kit).get(GOLD) === 1 && distance(bot.entity.position, START) > 1
  }
  if (distant) bot.on('goal_reached', onGoalReached)
  const result = await barter.run({ bot, clock }, { piglinId }, signal).finally(() => {
    if (distant) bot.off('goal_reached', onGoalReached)
  })
  if (!result.ok) {
    const targetAfter = piglinState(kit, piglinId)
    throw new Error(
      `${result.code}: ${result.detail}. Target state: ${JSON.stringify({ before: targetBefore, after: targetAfter })}`,
    )
  }
  await clock.sleep(SETTLE_MS)
  const after = carried(kit)
  assert.equal((before.get(GOLD) ?? 0) - (after.get(GOLD) ?? 0), result.out.spent)
  const gains = Object.fromEntries(
    [...after].flatMap(([item, count]) => {
      const gained = count - (before.get(item) ?? 0)
      return gained > 0 ? [[item, gained]] : []
    }),
  )
  assert(Object.keys(gains).length > 0, 'Bot did not pick up a barter item')
  assert.deepEqual(result.out.items, gains)
  if (distant) {
    assert(approachReached, 'No approach route completed before payment')
    return { ...result.out, startingDistance: targetBefore.distance, approachReached }
  }
  return result.out
}

async function cleanup(kit: CheckKit): Promise<void> {
  const { console: server } = kit.world
  await server.query(`gamemode spectator ${NAME}`)
  await server.query(`kill @e[type=piglin,tag=${TAG},${IN_BOX}]`)
  await server.query(`kill @e[type=item,${IN_BOX}]`)
  await server.query(`fill ${coords(MIN)} ${coords(MAX)} air`)
  await server.query(`clear ${NAME}`)
}

async function main() {
  const distant = process.argv.includes('--approach')
  const piglinStart = distant ? FAR_PIGLIN_START : PIGLIN_START
  const config = loadConfig(readProcessEnv())
  assert(
    config.rcon && loopback(config.rcon.host) && loopback(config.mc.host),
    'This probe requires local Minecraft and RCON',
  )
  const kit = await startCheck(NAME)
  let reserved = false
  try {
    await reservePlot(kit)
    reserved = true
    await populatePlot(kit, piglinStart)
    return await checkTrade(kit, piglinStart, distant)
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
  report('s10-barter', { ok: true, ...(await main()) })
} catch (error) {
  report('s10-barter', { ok: false, error: errorMessage(error) })
  process.exitCode = 1
}
