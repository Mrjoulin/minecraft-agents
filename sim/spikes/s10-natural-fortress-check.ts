// Checks find_fortress from local viewpoints at one naturally generated fortress.
// Usage: npx tsx sim/spikes/s10-natural-fortress-check.ts
import assert from 'node:assert/strict'
import { z } from 'zod'
import { Vec3 } from 'vec3'
import { findFortress } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { errorMessage, position, withTimeout, type Position } from '../../src/runtime/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { report } from './spike-kit.js'

const NAME = 'S10NaturalFort'
const DIMENSION = 'the_nether'
const PROBE = 's10-natural-fortress-clue'
const ORACLE_HEIGHT = 64
const ORACLE_RANGE_BLOCKS = 32
const MAX_FLOOR_CANDIDATES = 256
const MIN_VIEWPOINT_SPACING_BLOCKS = 6
const MAX_VIEWPOINTS = 5
const BRICKS = 'nether_bricks'
const AIR = new Set(['air', 'cave_air', 'void_air'])
const FLOOR_NEIGHBOURS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const
const POSITION_TOLERANCE = 0.25
const POSITION_WAIT_MS = 7000
const CHUNK_WAIT_MS = 12_000
const POLL_MS = 50
const LocateCoordinatesSchema = z.tuple([z.coerce.number().int(), z.coerce.number().int()])

const coordinates = ({ x, y, z }: Position) => `${x} ${y} ${z}`
const loopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)

type View = Pick<CheckKit['handle']['bot'], 'blockAt' | 'findBlocks' | 'registry'>

async function locateForProbe(kit: CheckKit): Promise<Vec3> {
  const reply = await kit.world.console.query(
    `execute in minecraft:${DIMENSION} positioned 0 ${ORACLE_HEIGHT} 0 run locate structure minecraft:fortress`,
  )
  const match = /minecraft:fortress is at \[\s*(-?\d+)\s*,\s*(?:~|-?\d+)\s*,\s*(-?\d+)\s*\]/i.exec(reply)
  assert(match, `Could not establish the probe's fortress from locate reply: ${reply}`)
  const [x, z] = LocateCoordinatesSchema.parse(match.slice(1))
  return new Vec3(x, ORACLE_HEIGHT, z)
}

async function teleportToViewpoint(kit: CheckKit, target: Vec3): Promise<void> {
  const { bot } = kit.handle
  const { console: server, clock } = kit.world
  const reply = await server.query(`execute in minecraft:${DIMENSION} run tp ${NAME} ${coordinates(target)}`)
  assert.match(reply, /teleported/i)
  const deadline = clock.now() + POSITION_WAIT_MS
  while (
    bot.game.dimension !== DIMENSION ||
    bot.entity.position.distanceTo(target) > POSITION_TOLERANCE ||
    !bot.blockAt(target)
  ) {
    assert(clock.now() < deadline, `Bot did not load the Nether viewpoint at ${coordinates(target)}`)
    await clock.sleep(POLL_MS)
  }
}

function hasClearance(bot: View, floor: Vec3): boolean {
  return [1, 2].every((height) => AIR.has(bot.blockAt(floor.offset(0, height, 0), false)?.name ?? ''))
}

function floorSupport(bot: View, floor: Vec3): number {
  return FLOOR_NEIGHBOURS.filter(
    ([dx, dz]) =>
      bot.blockAt(floor.offset(dx, 0, dz), false)?.name === BRICKS &&
      hasClearance(bot, floor.offset(dx, 0, dz)),
  ).length
}

function chooseViewpoints(bot: View, located: Vec3): Vec3[] {
  // The fixture oracle may inspect loaded blocks here. The skill receives only its actual viewpoint.
  const brick = bot.registry.blocksByName[BRICKS]
  assert(brick, 'Nether bricks are missing from the bot registry')
  const candidates = bot.findBlocks({
    point: located,
    matching: brick.id,
    maxDistance: ORACLE_RANGE_BLOCKS,
    count: MAX_FLOOR_CANDIDATES,
    useExtraInfo: ({ position }) =>
      position.distanceTo(located) <= ORACLE_RANGE_BLOCKS && hasClearance(bot, position),
  })
  const ranked = candidates
    .map((floor) => ({ floor, support: floorSupport(bot, floor), range: floor.distanceTo(located) }))
    .sort(
      (a, b) =>
        b.support - a.support ||
        a.range - b.range ||
        a.floor.x - b.floor.x ||
        a.floor.y - b.floor.y ||
        a.floor.z - b.floor.z,
    )
  const viewpoints: Vec3[] = []
  for (const { floor } of ranked) {
    const feet = floor.offset(0.5, 1, 0.5)
    if (viewpoints.every((point) => point.distanceTo(feet) >= MIN_VIEWPOINT_SPACING_BLOCKS))
      viewpoints.push(feet)
    if (viewpoints.length >= MAX_VIEWPOINTS) break
  }
  return viewpoints
}

async function inspectViewpoint(kit: CheckKit, viewpoint: Vec3) {
  await teleportToViewpoint(kit, viewpoint)
  const { bot } = kit.handle
  assert(hasClearance(bot, viewpoint.floored().offset(0, -1, 0)), 'Probe viewpoint is obstructed')
  let moveAttempts = 0
  const result = await findFortress.run(
    {
      bot,
      clock: kit.world.clock,
      movement: {
        moveTo: () => {
          moveAttempts += 1
          return Promise.resolve(false)
        },
        stop: () => undefined,
      },
    },
    {},
    new AbortController().signal,
  )
  if (result.ok) {
    assert.equal(moveAttempts, 0, 'Fortress clue should be visible from this viewpoint without walking')
    const clue = result.out.position
    const brick = bot.blockAt(new Vec3(clue.x, clue.y, clue.z))
    assert(brick?.name === BRICKS && bot.canSeeBlock(brick), 'Returned clue was not a visible Nether brick')
  }
  return { viewpoint: position(viewpoint.x, viewpoint.y, viewpoint.z), result, moveAttempts }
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
  const original = {
    mode: bot.game.gameMode,
    dimension: bot.game.dimension,
    position: bot.entity.position.clone(),
  }
  const physics = bot.physicsEnabled
  bot.physicsEnabled = false
  try {
    const located = await locateForProbe(kit)
    await server.query(`gamemode spectator ${NAME}`)
    await teleportToViewpoint(kit, located.offset(0.5, 0, 0.5))
    await withTimeout(bot.waitForChunksToLoad(), CHUNK_WAIT_MS, 'load the natural fortress vicinity')
    const viewpoints = chooseViewpoints(bot, located)
    assert(
      viewpoints.length > 0,
      `No clear brick-floor viewpoints near the located fortress at ${coordinates(located)}`,
    )
    const attempts: Awaited<ReturnType<typeof inspectViewpoint>>[] = []
    for (const viewpoint of viewpoints) {
      const attempt = await inspectViewpoint(kit, viewpoint)
      attempts.push(attempt)
      if (attempt.result.ok) return { oracle: { x: located.x, z: located.z }, attempts }
    }
    throw new Error(`No clue from the tested natural fortress viewpoints: ${JSON.stringify(attempts)}`)
  } finally {
    try {
      await server.query(
        `execute in minecraft:${original.dimension} run tp ${NAME} ${coordinates(original.position)}`,
      )
      await server.query(`gamemode ${original.mode} ${NAME}`)
    } finally {
      bot.physicsEnabled = physics
      bot.quit()
      await server.close()
    }
  }
}

try {
  report(PROBE, { ok: true, ...(await runProbe()) })
} catch (error) {
  report(PROBE, { ok: false, error: errorMessage(error) })
  process.exitCode = 1
}
