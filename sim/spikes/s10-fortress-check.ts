// Checks recognition of a synthetic visible brick patch on Java 1.21.4.
// Usage: npx tsx sim/spikes/s10-fortress-check.ts
import assert from 'node:assert/strict'
import { Vec3 } from 'vec3'
import { findFortress } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { distance, errorMessage, position, type Position } from '../../src/runtime/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { report } from './spike-kit.js'

const NAME = 'S10FortressCheck'
const DIMENSION = 'the_nether'
const WALL_MIN = position(2303, 160, 2304)
const WALL_MAX = position(2305, 161, 2304)
const VIEWPOINT = position(2304.5, 160, 2309.5)
const POSITION_TOLERANCE = 0.25
const WAIT_MS = 15_000
const POLL_MS = 50
const AIR = 'air'
const BRICKS = 'nether_bricks'
const PROBE = 's10-fortress-clue'

const WALL_CELLS = Array.from({ length: WALL_MAX.x - WALL_MIN.x + 1 }, (_, x) =>
  Array.from(
    { length: WALL_MAX.y - WALL_MIN.y + 1 },
    (_, y) => new Vec3(WALL_MIN.x + x, WALL_MIN.y + y, WALL_MIN.z),
  ),
).flat()
const coordinates = ({ x, y, z }: Position) => `${x} ${y} ${z}`
const loopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)

async function waitFor(kit: CheckKit, ready: () => boolean, label: string): Promise<void> {
  const { clock } = kit.world
  const deadline = clock.now() + WAIT_MS
  while (!ready()) {
    assert(clock.now() < deadline, `Timed out waiting for ${label}`)
    await clock.sleep(POLL_MS)
  }
}

function fixtureBlocks(kit: CheckKit) {
  return WALL_CELLS.map((pos) => kit.handle.bot.blockAt(pos))
}

function atViewpoint(kit: CheckKit): boolean {
  const { bot } = kit.handle
  return bot.game.dimension === DIMENSION && distance(bot.entity.position, VIEWPOINT) <= POSITION_TOLERANCE
}

async function reservePlot(kit: CheckKit): Promise<void> {
  const { console: server } = kit.world
  await server.query(`gamemode spectator ${NAME}`)
  const reply = await server.query(
    `execute in minecraft:${DIMENSION} run tp ${NAME} ${coordinates(VIEWPOINT)}`,
  )
  assert.match(reply, /teleported/i)
  // The roof is below this height in vanilla Java. Only the six verified air cells may be changed.
  await waitFor(kit, () => atViewpoint(kit) && fixtureBlocks(kit).every(Boolean), 'Nether fixture chunks')
  for (const [i, block] of fixtureBlocks(kit).entries()) {
    assert.equal(block?.name, AIR, `Fixture cell is occupied at ${String(WALL_CELLS[i])}`)
  }
}

async function replacePlotBlocks(kit: CheckKit, from: string, to: string): Promise<string> {
  const fill = `${coordinates(WALL_MIN)} ${coordinates(WALL_MAX)} minecraft:${to} replace minecraft:${from}`
  const reply = await kit.world.console.query(`execute in minecraft:${DIMENSION} run fill ${fill}`)
  await waitFor(kit, () => fixtureBlocks(kit).every((block) => block?.name === to), `fixture blocks ${to}`)
  return reply
}

async function recognisePatch(kit: CheckKit) {
  assert(atViewpoint(kit), 'Bot left the fixture viewpoint')
  const { bot } = kit.handle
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
  return { result, moveAttempts }
}

async function confirmNoClue(kit: CheckKit): Promise<void> {
  const { result, moveAttempts } = await recognisePatch(kit)
  assert(!result.ok && result.code === 'NO_PATH', `Unexpected baseline response: ${JSON.stringify(result)}`)
  assert.equal(moveAttempts, 1, 'Baseline should ask for one unavailable scouting walk')
}

async function checkClue(kit: CheckKit) {
  const { result, moveAttempts } = await recognisePatch(kit)
  const visibility = fixtureBlocks(kit).map((block) => block && kit.handle.bot.canSeeBlock(block))
  assert(result.ok, `${JSON.stringify(result)}. Fixture line of sight: ${JSON.stringify(visibility)}`)
  assert.equal(moveAttempts, 0, 'The fixture clue should be visible without movement')
  assert.equal(result.out.visibleBricks, WALL_CELLS.length)
  assert.equal(result.out.hasFenceOrStairs, false)
  assert(
    WALL_CELLS.some((cell) => distance(cell, result.out.position) === 0),
    'Clue lies outside the patch',
  )
  return result.out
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
  const original = {
    mode: bot.game.gameMode,
    dimension: bot.game.dimension,
    position: bot.entity.position.clone(),
  }
  const physics = bot.physicsEnabled
  let setupRequested = false
  bot.physicsEnabled = false
  try {
    await reservePlot(kit)
    await confirmNoClue(kit)
    setupRequested = true
    assert.match(
      await replacePlotBlocks(kit, AIR, BRICKS),
      new RegExp(`filled ${WALL_CELLS.length} blocks?`, 'i'),
    )
    const clue = await checkClue(kit)
    await replacePlotBlocks(kit, BRICKS, AIR)
    setupRequested = false
    await confirmNoClue(kit)
    return { clue, fixture: 'synthetic brick patch', restoredAirCells: WALL_CELLS.length }
  } finally {
    try {
      if (setupRequested) await replacePlotBlocks(kit, BRICKS, AIR)
    } finally {
      try {
        const { console: server } = kit.world
        await server.query(
          `execute in minecraft:${original.dimension} run tp ${NAME} ${coordinates(original.position)}`,
        )
        await server.query(`gamemode ${original.mode} ${NAME}`)
      } finally {
        bot.physicsEnabled = physics
        bot.quit()
        await kit.world.console.close()
      }
    }
  }
}

try {
  report(PROBE, { ok: true, ...(await runProbe()) })
} catch (error) {
  report(PROBE, { ok: false, error: errorMessage(error) })
  process.exitCode = 1
}
