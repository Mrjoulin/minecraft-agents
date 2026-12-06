// Exercises three bed rests, or waits for natural dawn with --shelter or --build-shelter.
import assert from 'node:assert/strict'
import { Vec3 } from 'vec3'
import { sleepSkill, surviveNightSkill } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { isNight } from '../../src/knowledge/index.js'
import { withTimeout } from '../../src/runtime/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { report } from './spike-kit.js'

const NAME = 'S2NightCheck'
const FLOOR = new Vec3(2816, 310, 2630)
const FAR_CORNER = FLOOR.offset(4, 0, 3)
const FOOT = FLOOR.offset(2, 1, 1)
const HEAD = FOOT.offset(1, 0, 0)
const START = FOOT.offset(-0.5, 0, 0.5)
const SHELTER = FLOOR.offset(3, 1, 2)
const SHELTER_START = FLOOR.offset(0.5, 1, 2.5)
const COVER = [
  SHELTER.offset(0, 2, 0),
  ...[SHELTER.offset(1, 0, 0), SHELTER.offset(0, 0, -1), SHELTER.offset(0, 0, 1)].flatMap((wall) => [
    wall,
    wall.offset(0, 1, 0),
  ]),
]
const BUILD_START = SHELTER.offset(0.5, 0, 0.5)
const BUILD_COVER = [...COVER, SHELTER.offset(1, 2, 0)]
const COBBLESTONE = 'cobblestone'
type Mode = 'bed' | 'shelter' | 'build-shelter'

const DAY_TICKS = 24_000
const NIGHT_START = 13_500
const LATE_NIGHT = 23_680
const SHELTER_LIMIT_MS = 30_000
const DAWN_LIMIT = 500
const NIGHTS = 3
const SETTLE_MS = 850
const CHUNK_LOAD_MS = 15_000

const coords = ({ x, y, z }: Vec3) => `${x} ${y} ${z}`
const loopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)

async function checkOnlyBot(kit: CheckKit): Promise<void> {
  const players = await kit.world.console.query('list')
  assert.match(players, new RegExp(`^There are 1 of a max of \\d+ players online: ${NAME}$`))
}

async function readTime(kit: CheckKit, unit: 'day' | 'daytime'): Promise<number> {
  const reply = await kit.world.console.query(`time query ${unit}`)
  const ticks = /(?:^|\s)(\d+)$/.exec(reply)?.[1]
  assert(ticks, reply)
  return Number(ticks)
}

async function setTime(kit: CheckKit, ticks: number): Promise<void> {
  const reply = await kit.world.console.query(`time set ${ticks}`)
  assert.match(reply, /^Set the time to \d+$/)
}

function checkAir(kit: CheckKit, mode: Mode): void {
  const { bot } = kit.handle
  for (let x = FLOOR.x; x <= FAR_CORNER.x; x++) {
    for (let z = FLOOR.z; z <= FAR_CORNER.z; z++) {
      assert.equal(bot.blockAt(new Vec3(x, FLOOR.y, z))?.name, 'air')
    }
  }
  const above =
    mode === 'bed' ? [FOOT, HEAD, START.floored()] : [SHELTER, SHELTER_START.floored(), ...BUILD_COVER]
  for (const pos of above) assert.equal(bot.blockAt(pos)?.name, 'air')
}

async function restOneNight(kit: CheckKit, day: number): Promise<number> {
  const { bot } = kit.handle
  const { console: server, clock, record } = kit.world
  await checkOnlyBot(kit)
  await setTime(kit, day * DAY_TICKS + NIGHT_START)
  await server.query(`tp ${NAME} ${coords(START)}`)
  await clock.sleep(SETTLE_MS)
  assert(isNight(bot.time.timeOfDay), 'Client did not observe night')
  const result = await sleepSkill.run(
    { bot, clock, record, onPathError: () => undefined },
    {},
    new AbortController().signal,
  )
  assert(result.ok, result.ok ? undefined : `${result.code}: ${result.detail}`)
  assert.equal(await readTime(kit, 'day'), day + 1, 'Expected the server to advance to the following day')
  assert((await readTime(kit, 'daytime')) < DAWN_LIMIT, 'Expected the bot to awaken near dawn')
  assert(bot.health > 0 && !bot.isSleeping, 'Expected the bot to be alive and awake')
  return result.took
}

async function stayUntilDawn(kit: CheckKit, day: number, mode: Mode): Promise<number> {
  const { bot } = kit.handle
  const { console: server, clock, record } = kit.world
  const start = mode === 'build-shelter' ? BUILD_START : SHELTER_START
  await server.query(`tp ${NAME} ${coords(start)}`)
  await setTime(kit, day * DAY_TICKS + LATE_NIGHT)
  await clock.sleep(SETTLE_MS)
  assert(!bot.time.isDay && bot.time.day === day, 'Client did not observe the expected late night')
  assert(bot.entity.position.distanceTo(start) < 1, 'Bot did not settle on the outside start')
  const result = await surviveNightSkill.run(
    { bot, clock, record, onPathError: () => undefined },
    {},
    AbortSignal.timeout(SHELTER_LIMIT_MS),
  )
  assert(result.ok, result.ok ? undefined : `${result.code}: ${result.detail}`)
  assert.equal(result.out.method, 'shelter')
  assert.equal(result.out.day, day + 1)
  assert.equal(await readTime(kit, 'day'), day + 1)
  assert((await readTime(kit, 'daytime')) < DAWN_LIMIT, 'Expected observed dawn after refuge')
  assert(bot.entity.position.floored().equals(SHELTER), 'Bot is outside the expected refuge')
  if (mode === 'build-shelter') checkBuiltShelter(kit)
  assert.equal(bot.pathfinder.goal, null, 'Refuge path was still active after dawn')
  assert(bot.health > 0, 'Bot did not survive the refuge check')
  return result.took
}

function checkBuiltShelter(kit: CheckKit): void {
  const { bot } = kit.handle
  for (const pos of BUILD_COVER) assert.equal(bot.blockAt(pos)?.name, COBBLESTONE, coords(pos))
  for (const dx of [-1, -2]) {
    const exit = SHELTER.offset(dx, 0, 0)
    assert.equal(bot.blockAt(exit)?.name, 'air', 'Expected clear feet at exit')
    assert.equal(bot.blockAt(exit.offset(0, 1, 0))?.name, 'air', 'Expected clear headroom at exit')
    assert.equal(bot.blockAt(exit.offset(0, -1, 0))?.name, 'sea_lantern', 'Expected support at exit')
  }
}

function carriedCobblestone(kit: CheckKit): number {
  return kit.handle.bot.inventory
    .items()
    .filter(({ name }) => name === COBBLESTONE)
    .reduce((sum, { count }) => sum + count, 0)
}

interface PlacedRefuge {
  readonly aboveFloor: Vec3[]
  floor: boolean
  carriedBefore?: number
}

async function buildRefuge(kit: CheckKit, placed: PlacedRefuge, mode: Mode): Promise<void> {
  const { console: server, clock } = kit.world
  await server.query(`gamemode spectator ${NAME}`)
  await server.query(`execute in minecraft:overworld run tp ${NAME} ${coords(START)}`)
  await withTimeout(kit.handle.bot.waitForChunksToLoad(), CHUNK_LOAD_MS, 'load night fixture')
  await clock.sleep(SETTLE_MS)
  checkAir(kit, mode)
  const fill = await server.query(`fill ${coords(FLOOR)} ${coords(FAR_CORNER)} sea_lantern`)
  placed.floor = /filled/i.test(fill)
  assert(placed.floor, fill)
  if (mode === 'shelter') {
    for (const pos of COVER) {
      const placedCover = await server.query(`setblock ${coords(pos)} stone`)
      assert.match(placedCover, /^Changed the block/)
      placed.aboveFloor.push(pos)
    }
  } else if (mode === 'bed') {
    for (const [pos, part] of [
      [FOOT, 'foot'],
      [HEAD, 'head'],
    ] as const) {
      const bed = await server.query(`setblock ${coords(pos)} red_bed[facing=east,part=${part}]`)
      assert.match(bed, /^Changed the block/)
      placed.aboveFloor.push(pos)
    }
  } else {
    placed.carriedBefore = carriedCobblestone(kit)
    const supply = await server.query(`give ${NAME} minecraft:${COBBLESTONE} ${BUILD_COVER.length}`)
    assert.match(supply, /^Gave /)
  }
  await server.query(`gamemode survival ${NAME}`)
}

async function removeRefuge(kit: CheckKit, placed: PlacedRefuge, mode: Mode): Promise<void> {
  const { console: server, clock } = kit.world
  await server.query(`gamemode spectator ${NAME}`)
  for (const pos of placed.aboveFloor) await server.query(`setblock ${coords(pos)} air`)
  if (placed.carriedBefore !== undefined) {
    for (const pos of BUILD_COVER) {
      await server.query(
        `execute if block ${coords(pos)} minecraft:${COBBLESTONE} run setblock ${coords(pos)} air`,
      )
    }
    const excess = carriedCobblestone(kit) - placed.carriedBefore
    if (excess > 0) await server.query(`clear ${NAME} minecraft:${COBBLESTONE} ${excess}`)
  }
  if (!placed.floor) return
  await server.query(`fill ${coords(FLOOR)} ${coords(FAR_CORNER)} air`)
  await clock.sleep(SETTLE_MS)
  checkAir(kit, mode)
}

async function restoreWorld(
  kit: CheckKit,
  placed: PlacedRefuge,
  mode: Mode,
  initialTime?: number,
): Promise<void> {
  try {
    await removeRefuge(kit, placed, mode)
  } finally {
    if (initialTime !== undefined) await setTime(kit, initialTime)
  }
}

async function main(): Promise<void> {
  const config = loadConfig(readProcessEnv())
  assert(config.rcon && loopback(config.rcon.host) && loopback(config.mc.host), 'Use the local test server')
  const kit = await startCheck(NAME)
  const { console: server } = kit.world
  const { bot } = kit.handle
  const mode: Mode = process.argv.includes('--build-shelter')
    ? 'build-shelter'
    : process.argv.includes('--shelter')
      ? 'shelter'
      : 'bed'
  const placed: PlacedRefuge = { aboveFloor: [], floor: false }
  let initialTime: number | undefined
  const durations: number[] = []
  let died = false
  const onDeath = () => {
    died = true
  }
  bot.on('death', onDeath)
  try {
    await checkOnlyBot(kit)
    assert.match(await server.query('gamerule doDaylightCycle'), /currently set to: true$/)
    assert.match(await server.query('gamerule doMobSpawning'), /currently set to: true$/)
    assert.match(await server.query('difficulty'), /Normal$/i)
    await buildRefuge(kit, placed, mode)
    const day = await readTime(kit, 'day')
    initialTime = day * DAY_TICKS + (await readTime(kit, 'daytime'))
    const nights = mode === 'bed' ? NIGHTS : 1
    for (let night = 0; night < nights; night++) {
      durations.push(
        await (mode === 'bed' ? restOneNight(kit, day + night) : stayUntilDawn(kit, day + night, mode)),
      )
      assert(!died, 'Bot died during the night fixture')
    }
  } finally {
    try {
      await restoreWorld(kit, placed, mode, initialTime)
    } finally {
      bot.removeListener('death', onDeath)
      bot.quit()
      await server.close()
    }
  }
  report(mode === 'bed' ? 's2-three-night-sleep' : `s2-${mode}-dawn`, {
    nights: durations.length,
    durations,
    died,
  })
}

await main()
