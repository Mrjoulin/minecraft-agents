// Runs against the local 1.21.4 server. The fixture occupies one initially empty sky chunk.
import assert from 'node:assert/strict'
import { Vec3 } from 'vec3'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { DOOR, LOGS } from '../../src/knowledge/index.js'
import {
  distance,
  errorMessage,
  offset,
  position,
  withTimeout,
  type Position,
} from '../../src/runtime/index.js'
import { latestRunLog, readEvents } from '../../src/telemetry/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { report } from './spike-kit.js'

const BOT = 'S1RuntimeCheck'
const ORIGIN = position(2048, 311, 2048)
const PLATFORM_MIN = offset(ORIGIN, 1, -1, 1)
const PLATFORM_MAX = offset(ORIGIN, 14, -1, 14)
const FIXTURE_MAX = offset(PLATFORM_MAX, 0, 3, 0)
const START = offset(ORIGIN, 3, 0, 3)
const WALK_TARGET = offset(ORIGIN, 10, 0, 3)
const CANCEL_TARGET = offset(ORIGIN, 3, 0, 11)
const NEXT_TARGET = offset(ORIGIN, 10, 0, 11)
const CHEST = offset(ORIGIN, 10, 0, 8)
const TABLE = offset(ORIGIN, 7, 0, 9)
const DOOR_BOTTOM = offset(ORIGIN, 5, 0, 9)
const DOOR_OUTSIDE = offset(DOOR_BOTTOM, 0, 0, 1)
const DOOR_START = offset(DOOR_OUTSIDE, -1, 0, 0)
const BUILD_CELLS = [offset(ORIGIN, 6, 0, 6), offset(ORIGIN, 7, 0, 6)] as const
const CHUNK_LOAD_MS = 15_000
const SETTLE_MS = 500
const WALK_MS = 10_000
const CANCEL_AFTER_MS = 250
const WALK_RANGE = 1
const REACHED_RADIUS = 2
const PLANKS_WANTED = 4
const LOGS_TO_DEPOSIT = 5
const LOGS_GIVEN = 6
const LOGS_FOR_DOOR = 5
const LOG_ITEM = 'oak_log'

const coords = ({ x, y, z }: Position) => `${x} ${y} ${z}`
const isLoopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)

function assertEmptyFixture(kit: CheckKit): void {
  for (let x = PLATFORM_MIN.x; x <= FIXTURE_MAX.x; x++) {
    for (let y = PLATFORM_MIN.y; y <= FIXTURE_MAX.y; y++) {
      for (let z = PLATFORM_MIN.z; z <= FIXTURE_MAX.z; z++) {
        assert.equal(
          kit.handle.bot.blockAt(new Vec3(x, y, z))?.name,
          'air',
          `Fixture occupied at ${x} ${y} ${z}`,
        )
      }
    }
  }
}

async function loadFixtureChunk(kit: CheckKit): Promise<void> {
  const { console: server, clock } = kit.world
  await server.query(`gamemode spectator ${BOT}`)
  await server.query(`execute in minecraft:overworld run tp ${BOT} ${coords(START)}`)
  await clock.sleep(SETTLE_MS)
  await withTimeout(kit.handle.bot.waitForChunksToLoad(), CHUNK_LOAD_MS, 'load fixture chunk')
  assertEmptyFixture(kit)
}

async function buildFixture(kit: CheckKit): Promise<void> {
  const { console: server, clock } = kit.world
  const floor = await server.query(`fill ${coords(PLATFORM_MIN)} ${coords(PLATFORM_MAX)} stone`)
  const width = PLATFORM_MAX.x - PLATFORM_MIN.x + 1
  const depth = PLATFORM_MAX.z - PLATFORM_MIN.z + 1
  assert.match(floor, new RegExp(`filled ${width * depth} block`, 'i'))
  assert.match(await server.query(`setblock ${coords(CHEST)} chest`), /changed the block/i)
  await server.query(`tp ${BOT} ${coords(START)}`)
  await server.query(`clear ${BOT}`)
  await server.query(`gamemode survival ${BOT}`)
  await clock.sleep(SETTLE_MS)
}

function assertReached(kit: CheckKit, target: Position): void {
  const here = kit.handle.body.position()
  assert(here && distance(here, target) <= REACHED_RADIUS, `Bot did not reach ${coords(target)}`)
}

async function checkMovement(kit: CheckKit): Promise<void> {
  const { body, bot } = kit.handle
  const invalid = await kit.handle.executeSkill('go_to', { position: { x: 'invalid' } })
  assert(!invalid.ok, 'go_to accepted invalid coordinates')
  assertReached(kit, START)

  body.stopMoving()
  const moved = await kit.handle.executeSkill('go_to', {
    position: WALK_TARGET,
    range: WALK_RANGE,
    timeoutMs: WALK_MS,
  })
  assert(moved.ok, moved.ok ? undefined : moved.detail)
  assertReached(kit, WALK_TARGET)

  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort()
  }, CANCEL_AFTER_MS)
  try {
    const result = await kit.handle.executeSkill(
      'go_to',
      { position: CANCEL_TARGET, range: WALK_RANGE },
      {
        signal: controller.signal,
        timeoutMs: WALK_MS,
      },
    )
    assert(!result.ok && result.code === 'CANCELLED', 'In-flight go_to did not return CANCELLED')
  } finally {
    clearTimeout(timer)
  }
  assert(!bot.pathfinder.isMoving(), 'Pathfinder still running after cancellation')
  assert(await body.goNear(NEXT_TARGET, WALK_RANGE, WALK_MS), body.lastPathError())
  assertReached(kit, NEXT_TARGET)
}

async function checkLegacySkills(kit: CheckKit) {
  const { body } = kit.handle
  await kit.world.console.query(`give ${BOT} ${LOG_ITEM} ${LOGS_GIVEN}`)
  await kit.world.clock.sleep(SETTLE_MS)

  assert.equal(await body.craftPlanks(PLANKS_WANTED), PLANKS_WANTED)
  const placed: Position[] = []
  const built = await body.buildCells(BUILD_CELLS, { onPlaced: (cell) => placed.push(cell) })
  assert.deepEqual(built, { placed: BUILD_CELLS.length, remaining: 0 })
  assert.deepEqual(placed, BUILD_CELLS)
  assert(
    BUILD_CELLS.every((cell) => body.isBuilt(cell)),
    'Build cells missing from world',
  )

  assert.equal(await body.depositToChest(CHEST, LOGS, LOGS_TO_DEPOSIT), LOGS_TO_DEPOSIT)
  assert.equal(await body.readChest(CHEST, LOGS), LOGS_TO_DEPOSIT)
  const namedRead = await kit.handle.executeSkill('read_chest', { position: CHEST, pattern: LOG_ITEM })
  assert(
    namedRead.ok && namedRead.out === LOGS_TO_DEPOSIT,
    'Named chest read did not return the deposited logs',
  )
  assert.equal(await body.withdrawFromChest(CHEST, LOGS, LOGS_TO_DEPOSIT), LOGS_TO_DEPOSIT)
  assert.equal(body.count(LOGS), LOGS_TO_DEPOSIT)
  assert.equal(await body.readChest(CHEST, LOGS), 0)

  return checkDoor(kit)
}

async function checkDoor(kit: CheckKit) {
  const { body } = kit.handle
  const { console: server, clock } = kit.world
  await server.query(`clear ${BOT}`)
  await server.query(`tp ${BOT} ${coords(DOOR_START)}`)
  await server.query(`give ${BOT} ${LOG_ITEM} ${LOGS_FOR_DOOR}`)
  await clock.sleep(SETTLE_MS)
  assertReached(kit, DOOR_START)
  assert.equal(body.count(LOGS), LOGS_FOR_DOOR)
  const door = await body.craftAndPlaceDoor({
    chest: CHEST,
    table: TABLE,
    door: { bottom: DOOR_BOTTOM, outside: DOOR_OUTSIDE },
  })
  assert(door.ok, `Door skill failed at ${door.step}`)
  const upper = offset(DOOR_BOTTOM, 0, 1, 0)
  const cachedDoorAtReturn = { lower: body.isBuilt(DOOR_BOTTOM, DOOR), upper: body.isBuilt(upper, DOOR) }
  // Mineflayer can resolve placement on the first update, before the second half reaches its cache.
  await checkDoorHalf(kit, DOOR_BOTTOM, 'lower')
  await checkDoorHalf(kit, upper, 'upper')
  return cachedDoorAtReturn
}

async function checkDoorHalf(kit: CheckKit, target: Position, half: 'lower' | 'upper'): Promise<void> {
  const reply = await kit.world.console.query(
    `execute if block ${coords(target)} minecraft:oak_door[half=${half}]`,
  )
  assert.match(reply, /Test passed/i, `Door ${half} half missing at ${coords(target)}. RCON reply: ${reply}`)
}

function checkTelemetry(logFile: string): void {
  const events = readEvents(logFile).filter((event) => event.agent === BOT)
  const goTo = events.filter((event) => event.skill === 'go_to')
  const walks = goTo.filter((event) => event.kind === 'skill.end')
  assert.equal(goTo.filter((event) => event.kind === 'skill.start').length, walks.length)
  assert.equal(walks.filter((event) => event.ok === true).length, 2)
  assert.equal(walks.filter((event) => event.code === 'CANCELLED').length, 1)
  assert.equal(
    events.filter((event) => event.kind === 'skill.progress' && event.skill === 'build_cells').length,
    BUILD_CELLS.length,
  )
  const namedRead = events.some(
    ({ kind, skill, args }) =>
      kind === 'skill.start' &&
      skill === 'read_chest' &&
      typeof args === 'object' &&
      args !== null &&
      'pattern' in args &&
      args.pattern === LOG_ITEM,
  )
  assert(namedRead, 'Named chest read did not record its exact item filter')
}

async function cleanup(kit: CheckKit): Promise<void> {
  const { console: server } = kit.world
  await server.query(`gamemode spectator ${BOT}`)
  await server.query(`fill ${coords(PLATFORM_MIN)} ${coords(FIXTURE_MAX)} air`)
  await server.query(`clear ${BOT}`)
}

async function main() {
  const config = loadConfig(readProcessEnv())
  assert(
    config.rcon && isLoopback(config.rcon.host) && isLoopback(config.mc.host),
    'This check requires local Minecraft and RCON',
  )
  const kit = await startCheck(BOT)
  let fixtureReserved = false
  try {
    assert.equal(typeof kit.handle.executeSkill, 'function', 'Body does not expose executeSkill')
    kit.world.record('gm', { text: `${BOT} started` })
    const logFile = latestRunLog(kit.config.logDir)
    assert(logFile, 'Runtime check log is missing')
    await loadFixtureChunk(kit)
    fixtureReserved = true
    await buildFixture(kit)
    await checkMovement(kit)
    const cachedDoorAtReturn = await checkLegacySkills(kit)
    checkTelemetry(logFile)
    return cachedDoorAtReturn
  } finally {
    try {
      if (fixtureReserved) await cleanup(kit)
    } finally {
      kit.handle.bot.quit()
      await kit.world.console.close()
    }
  }
}

try {
  const cachedDoorAtReturn = await main()
  report('s1-runtime', {
    ok: true,
    cachedDoorAtReturn,
    checked: [
      'movement',
      'cancellation',
      'next walk',
      'craft',
      'build',
      'deposit',
      'read chest',
      'withdraw',
      'door',
      'telemetry',
    ],
  })
} catch (error) {
  report('s1-runtime', { ok: false, error: errorMessage(error) })
  process.exitCode = 1
}
