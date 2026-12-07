// Local Minecraft 1.21.4: npx tsx sim/spikes/s6-retreat-check.ts /path/to/S2/src/body/index.ts
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Vec3 } from 'vec3'
import { createRetreatSkill, type RetreatMovement } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { errorMessage, withTimeout } from '../../src/runtime/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { readNumber, report } from './spike-kit.js'

const BOT = 'S6RetreatCheck'
const TAG = 'lane3_s6_retreat_check'
const MIN = new Vec3(2688, 308, 2688)
const MAX = MIN.offset(22, 5, 4)
const START = MIN.offset(17.5, 1, 2.5)
const THREAT = START.offset(2, 0, 0)
const LIGHTS = [4, 10, 16, 20].map((x) => MIN.offset(x, 5, 2))
const SIZE = MAX.minus(MIN)
const AREA = `x=${MIN.x},y=${MIN.y},z=${MIN.z},dx=${SIZE.x},dy=${SIZE.y},dz=${SIZE.z}`
const ZOMBIES = `type=minecraft:zombie,tag=${TAG},${AREA}`
const SELECTOR = `@e[${ZOMBIES}]`
const POLL_MS = 100
const ENTITY_MS = 5_000
const LOAD_MS = 15_000
const REQUIRED_DISTANCE = 5
const STARTING_MELEE_RANGE = 3
const POSITION_TOLERANCE = 0.75

const coords = ({ x, y, z }: Vec3) => `${x} ${y} ${z}`
const loopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)
const query = (kit: CheckKit, command: string) =>
  kit.world.console.query(`execute in minecraft:overworld run ${command}`)

async function loadMovement(entry: string): Promise<RetreatMovement> {
  const module: unknown = await import(pathToFileURL(resolve(entry)).href)
  assert(
    module !== null && typeof module === 'object' && 'fleeSkill' in module,
    'The adapter does not export fleeSkill',
  )
  const { fleeSkill } = module
  assert(
    fleeSkill !== null &&
      typeof fleeSkill === 'object' &&
      'run' in fleeSkill &&
      typeof fleeSkill.run === 'function',
    'The adapter must expose fleeSkill.run',
  )
  // The explicitly supplied S2 body barrel provides the typed flee contract across worktrees.
  return fleeSkill as RetreatMovement
}

function assertEmpty(kit: CheckKit): void {
  for (let x = MIN.x; x <= MAX.x; x += 1) {
    for (let y = MIN.y; y <= MAX.y; y += 1) {
      for (let z = MIN.z; z <= MAX.z; z += 1) {
        assert.equal(
          kit.handle.bot.blockAt(new Vec3(x, y, z))?.name,
          'air',
          `Retreat fixture occupied at ${x} ${y} ${z}`,
        )
      }
    }
  }
}

async function relocate(kit: CheckKit): Promise<void> {
  await query(kit, `gamemode spectator ${BOT}`)
  const moved = await query(kit, `tp ${BOT} ${coords(START)}`)
  assert.match(moved, /teleported/i)
  await withTimeout(kit.handle.bot.waitForChunksToLoad(), LOAD_MS, 'load retreat fixture')
  await kit.world.clock.sleep(POLL_MS)
}

async function build(kit: CheckKit): Promise<void> {
  const result = await query(kit, `fill ${coords(MIN)} ${coords(MAX)} stone hollow`)
  assert.match(result, /filled/i)
  for (const light of LIGHTS) {
    assert.match(await query(kit, `setblock ${coords(light)} glowstone`), /changed the block/i)
  }
}

async function assertNoBystanders(kit: CheckKit): Promise<void> {
  const reply = await query(kit, `execute if entity @a[name=!${BOT},${AREA}]`)
  assert.match(reply, /test failed/i, `The S6 retreat fixture is occupied: ${reply}`)
}

async function takeStart(kit: CheckKit): Promise<void> {
  const { bot } = kit.handle
  const { clock } = kit.world
  const mode = await query(kit, `gamemode survival ${BOT}`)
  assert.match(mode, /survival/i)
  // The spectator's earlier teleport only loads the area. Start survival above the completed floor.
  const moved = await query(kit, `tp ${BOT} ${coords(START)}`)
  assert.match(moved, /teleported/i)
  const deadline = clock.now() + ENTITY_MS
  while (clock.now() < deadline) {
    const here = bot.entity.position
    if (here.distanceTo(START) < POSITION_TOLERANCE && bot.entity.onGround) return
    await clock.sleep(POLL_MS)
  }
  const actual = await query(kit, `data get entity ${BOT} Pos`)
  throw new Error(
    `Bot did not settle on the retreat floor at ${coords(START)}. Bot position: ${coords(bot.entity.position)}. Server: ${actual}`,
  )
}

function inFixture({ x, y, z }: Vec3): boolean {
  return x > MIN.x && x < MAX.x && y > MIN.y && y < MAX.y && z > MIN.z && z < MAX.z
}

async function waitForThreat(kit: CheckKit) {
  const { bot } = kit.handle
  const { clock } = kit.world
  const deadline = clock.now() + ENTITY_MS
  while (clock.now() < deadline) {
    const threat = Object.values(bot.entities).find(
      (entity) => entity.isValid && entity.name === 'zombie' && inFixture(entity.position),
    )
    if (threat) return threat
    await clock.sleep(POLL_MS)
  }
  const serverPos = await query(kit, `data get entity @e[${ZOMBIES},limit=1] Pos`)
  throw new Error(
    `No active threat entered the retreat fixture view from ${coords(bot.entity.position)}. Server: ${serverPos}`,
  )
}

async function rehearseRetreat(kit: CheckKit, movement: RetreatMovement) {
  const { bot } = kit.handle
  const { clock, record } = kit.world
  await takeStart(kit)
  const spawn = await query(
    kit,
    `summon minecraft:zombie ${coords(THREAT)} {PersistenceRequired:1b,Tags:["${TAG}"]}`,
  )
  assert.match(spawn, /summoned/i)
  const threat = await waitForThreat(kit)
  const initialDistance = bot.entity.position.distanceTo(threat.position)
  assert(
    initialDistance <= STARTING_MELEE_RANGE,
    `Initial threat was ${initialDistance.toFixed(2)} blocks away. Bot: ${coords(bot.entity.position)}. Zombie: ${coords(threat.position)}`,
  )
  const retreat = createRetreatSkill(movement)
  const result = await retreat.run(
    { bot, clock, record, onPathError: () => undefined },
    { id: threat.id },
    new AbortController().signal,
  )
  assert(
    result.ok,
    result.ok
      ? undefined
      : `${result.code}: ${result.detail}. Bot: ${coords(bot.entity.position)}. Zombie: ${coords(threat.position)}`,
  )
  const actual = bot.entity.position
  assert(
    actual.distanceTo(threat.position) >= REQUIRED_DISTANCE,
    'The zombie remained within the retreat distance',
  )
  assert.equal(bot.blockAt(actual.floored().offset(0, -1, 0))?.name, 'stone')
  assert.equal(bot.pathfinder.goal, null, 'The refuge goal remained owned after retreat')
  assert(((await readNumber(kit, BOT, 'Health')) ?? 0) > 0, 'Bot did not survive the retreat')
  return {
    initialDistance,
    finalDistance: result.out.distance,
    position: result.out.position,
    took: result.took,
  }
}

async function clean(kit: CheckKit): Promise<void> {
  await relocate(kit)
  await assertNoBystanders(kit)
  await query(kit, `kill ${SELECTOR}`)
  assert.match(
    await query(kit, `execute if entity ${SELECTOR}`),
    /test failed/i,
    'Tagged retreat threat remained',
  )
  await query(kit, `kill @e[type=minecraft:item,${AREA}]`)
  const bounds = `${coords(MIN)} ${coords(MAX)}`
  await query(kit, `fill ${bounds} air replace glowstone`)
  await query(kit, `fill ${bounds} air replace stone`)
  await kit.world.clock.sleep(POLL_MS)
  assertEmpty(kit)
}

async function main() {
  const entry = process.argv[2]
  assert(entry, 'Pass the S2 body barrel as the live movement adapter')
  const movement = await loadMovement(entry)
  const config = loadConfig(readProcessEnv())
  assert(config.rcon && loopback(config.rcon.host) && loopback(config.mc.host), 'Use the local test server')
  assert.equal(config.mc.version, '1.21.4')
  const kit = await startCheck(BOT)
  let reserved = false
  try {
    assert.match(await kit.world.console.query('difficulty'), /difficulty is normal/i)
    await relocate(kit)
    await assertNoBystanders(kit)
    assertEmpty(kit)
    assert.match(
      await query(kit, `execute if entity ${SELECTOR}`),
      /test failed/i,
      'Previous retreat fixture occupied',
    )
    reserved = true
    await build(kit)
    return await rehearseRetreat(kit, movement)
  } finally {
    try {
      if (reserved) await clean(kit)
    } finally {
      kit.handle.bot.quit()
      await kit.world.console.close()
    }
  }
}

try {
  report('s6-retreat', { ok: true, ...(await main()) })
} catch (error) {
  report('s6-retreat', { ok: false, error: errorMessage(error) })
  process.exitCode = 1
}
