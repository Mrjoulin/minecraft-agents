// Local Java 1.21.4 probe. Pass the absolute path to the S12 end-footing.ts module from PR #69.
import assert from 'node:assert/strict'
import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Vec3 } from 'vec3'
import { createEndWalkStep } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { distance, errorMessage, offset, position, type Position } from '../../src/runtime/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { report } from './spike-kit.js'

const NAME = 'S12WalkCheck'
const END = 'minecraft:the_end'
const PAD_MIN = position(3348, 238, 3493)
const PAD_MAX = position(3355, 238, 3500)
const STAGING = position(3351.5, 241, 3496.5)
const AXIS_START = position(3350.5, 239, 3495.5)
const DIAGONAL_START = position(3352.5, 239, 3497.5)
const EDGE_START = position(3355.2, 239, 3497.5)
const START_TOLERANCE = 0.03
const ARRIVAL_TOLERANCE = 0.2
const MIN_TRAVEL = 0.8
const REST_SPEED = 0.02
const SETTLE_MS = 250
const WAIT_MS = 15_000
const POLL_MS = 50
const DEGREES_PER_RADIAN = 180 / Math.PI
type Inspector = Parameters<typeof createEndWalkStep>[0]
type Walk = ReturnType<typeof createEndWalkStep>
interface VisitorState {
  readonly mode: CheckKit['handle']['bot']['game']['gameMode']
  readonly dimension: string
  readonly position: Position
  readonly rotation: string
  readonly physics: boolean
}

const coords = ({ x, y, z }: Position) => `${x} ${y} ${z}`
const loopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)
const queryEnd = (kit: CheckKit, command: string) =>
  kit.world.console.query(`execute in ${END} run ${command}`)

async function loadInspector(path: string | undefined): Promise<Inspector> {
  assert(path && isAbsolute(path), 'Pass the absolute path to PR #69 src/body/skills/end/end-footing.ts')
  const module: unknown = await import(pathToFileURL(path).href)
  assert(module && typeof module === 'object' && 'inspectEndFooting' in module)
  assert.equal(
    typeof module.inspectEndFooting,
    'function',
    'Expected the exported inspectEndFooting function',
  )
  return module.inspectEndFooting as Inspector
}

async function waitFor(kit: CheckKit, description: string, test: () => boolean): Promise<void> {
  const { clock } = kit.world
  const deadline = clock.now() + WAIT_MS
  while (clock.now() < deadline) {
    if (test()) return
    await clock.sleep(POLL_MS)
  }
  throw new Error(`Timed out waiting for ${description}`)
}

async function teleportEnd(kit: CheckKit, to: Position): Promise<void> {
  const { bot } = kit.handle
  assert.match(await queryEnd(kit, `tp ${NAME} ${coords(to)}`), /teleported/i)
  await waitFor(
    kit,
    `End position ${coords(to)}`,
    () => bot.game.dimension === 'the_end' && distance(bot.entity.position, to) <= START_TOLERANCE,
  )
}

async function spectate(kit: CheckKit): Promise<void> {
  await kit.world.console.query(`gamemode spectator ${NAME}`)
  await waitFor(kit, 'spectator mode', () => kit.handle.bot.game.gameMode === 'spectator')
}

function allBlocksAre(kit: CheckKit, min: Position, max: Position, name: string): boolean {
  const { bot } = kit.handle
  const heights = Array.from({ length: max.y - min.y + 1 }, (_unused, index) => min.y + index)
  for (let x = min.x; x <= max.x; x++) {
    for (let z = min.z; z <= max.z; z++) {
      if (!heights.every((y) => bot.blockAt(new Vec3(x, y, z))?.name === name)) return false
    }
  }
  return true
}

async function preparePlot(kit: CheckKit): Promise<void> {
  await spectate(kit)
  await teleportEnd(kit, STAGING)
  await waitFor(kit, 'loaded plot corners', () =>
    [PAD_MIN, offset(PAD_MAX, 2, 3, 0)].every(
      ({ x, y, z }) => kit.handle.bot.blockAt(new Vec3(x, y, z)) !== null,
    ),
  )
  assert(
    allBlocksAre(kit, PAD_MIN, offset(PAD_MAX, 2, 3, 0), 'air'),
    'Walk pad or braking edge is occupied or unreadable',
  )
}

async function startOnPad(kit: CheckKit, at: Position): Promise<void> {
  const { bot } = kit.handle
  bot.physicsEnabled = false
  await spectate(kit)
  await teleportEnd(kit, at)
  await kit.world.console.query(`gamemode survival ${NAME}`)
  await waitFor(kit, 'survival mode', () => bot.game.gameMode === 'survival')
  await teleportEnd(kit, at)
  bot.physicsEnabled = true
  await waitFor(
    kit,
    `grounded at ${coords(at)}`,
    () =>
      bot.entity.onGround &&
      distance(bot.entity.position, at) <= START_TOLERANCE &&
      Math.hypot(bot.entity.velocity.x, bot.entity.velocity.z) <= REST_SPEED,
  )
}

async function confirmedWalk(kit: CheckKit, walk: Walk, from: Position, to: Position) {
  await startOnPad(kit, from)
  const { bot } = kit.handle
  const { clock } = kit.world
  const result = await walk({ bot, clock }, from, to, new AbortController().signal)
  assert(result.ok, JSON.stringify(result))
  assert.equal(bot.getControlState('forward'), false)
  assert(distance(bot.entity.position, result.out.position) <= START_TOLERANCE)
  await clock.sleep(SETTLE_MS)
  const actual = bot.entity.position.clone()
  const advanced = distance(actual, from)
  const remaining = distance(actual, to)
  assert(
    bot.entity.onGround && advanced >= MIN_TRAVEL && remaining <= ARRIVAL_TOLERANCE,
    JSON.stringify({ from, to, actual, advanced, remaining }),
  )
  assert.equal(bot.getControlState('forward'), false)
  return { advanced, remaining, forward: bot.getControlState('forward') }
}

async function rejectedEdge(kit: CheckKit, walk: Walk, inspect: Inspector) {
  await startOnPad(kit, EDGE_START)
  const { bot } = kit.handle
  const { clock } = kit.world
  const to = offset(EDGE_START, 0.35, 0, 0)
  assert.equal(inspect(bot, EDGE_START, to), 'supported', 'Only the braking envelope should lose support')
  const result = await walk({ bot, clock }, EDGE_START, to, new AbortController().signal)
  assert(!result.ok && result.code === 'DANGER', JSON.stringify(result))
  await clock.sleep(SETTLE_MS)
  const advanced = distance(bot.entity.position, EDGE_START)
  assert(bot.entity.onGround && advanced <= START_TOLERANCE, JSON.stringify({ advanced, result }))
  assert.equal(bot.getControlState('forward'), false)
  return { code: result.code, advanced, forward: bot.getControlState('forward') }
}

function snapshot(kit: CheckKit): VisitorState {
  const { bot } = kit.handle
  const { yaw, pitch } = bot.entity
  return {
    mode: bot.game.gameMode,
    dimension: bot.game.dimension,
    position: bot.entity.position.clone(),
    rotation: `${180 - yaw * DEGREES_PER_RADIAN} ${-pitch * DEGREES_PER_RADIAN}`,
    physics: bot.physicsEnabled,
  }
}

async function restore(kit: CheckKit, original: VisitorState, reserved: boolean): Promise<void> {
  const { bot } = kit.handle
  const { console: server } = kit.world
  bot.physicsEnabled = false
  try {
    await spectate(kit)
    if (reserved) {
      await teleportEnd(kit, STAGING)
      const cleanup = await queryEnd(
        kit,
        `fill ${coords(PAD_MIN)} ${coords(PAD_MAX)} minecraft:air replace minecraft:end_stone`,
      )
      assert.match(cleanup.trim(), /^(Successfully filled \d+ block\(s\)|No blocks were filled)$/)
      await waitFor(kit, 'restored pad air', () => allBlocksAre(kit, PAD_MIN, PAD_MAX, 'air'))
    }
  } finally {
    try {
      assert.match(original.dimension, /^(overworld|the_nether|the_end)$/)
      const location = `${coords(original.position)} ${original.rotation}`
      assert.match(
        await server.query(`execute in minecraft:${original.dimension} run tp ${NAME} ${location}`),
        /teleported/i,
      )
      await server.query(`gamemode ${original.mode} ${NAME}`)
      await waitFor(
        kit,
        'restored bot mode, dimension and position',
        () =>
          bot.game.gameMode === original.mode &&
          bot.game.dimension === original.dimension &&
          distance(bot.entity.position, original.position) <= START_TOLERANCE,
      )
    } finally {
      bot.physicsEnabled = original.physics
      bot.quit()
      await server.close()
    }
  }
}

async function main() {
  const inspect = await loadInspector(process.argv[2])
  const config = loadConfig(readProcessEnv())
  assert(config.rcon && loopback(config.rcon.host) && loopback(config.mc.host), 'Use the local test server')
  assert.equal(config.mc.version, '1.21.4')
  const kit = await startCheck(NAME)
  const original = snapshot(kit)
  let reserved = false
  kit.handle.bot.physicsEnabled = false
  try {
    await preparePlot(kit)
    reserved = true
    assert.match(
      await queryEnd(
        kit,
        `fill ${coords(PAD_MIN)} ${coords(PAD_MAX)} minecraft:end_stone replace minecraft:air`,
      ),
      /^Successfully filled 64 block\(s\)$/,
    )
    await waitFor(kit, 'End stone pad', () => allBlocksAre(kit, PAD_MIN, PAD_MAX, 'end_stone'))
    const walk = createEndWalkStep(inspect)
    const axis = await confirmedWalk(kit, walk, AXIS_START, offset(AXIS_START, 1, 0, 0))
    const diagonal = await confirmedWalk(kit, walk, DIAGONAL_START, offset(DIAGONAL_START, 0.6, 0, 0.8))
    return { axis, diagonal, edge: await rejectedEdge(kit, walk, inspect) }
  } finally {
    await restore(kit, original, reserved)
  }
}

try {
  report('s12-end-walk', { ok: true, ...(await main()) })
} catch (error) {
  report('s12-end-walk', { ok: false, error: errorMessage(error) })
  process.exitCode = 1
}
