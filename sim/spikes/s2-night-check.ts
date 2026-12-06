// Exercises the sleep skill at three successive nightfalls with one bot in a furnished refuge.
import assert from 'node:assert/strict'
import { Vec3 } from 'vec3'
import { sleepSkill } from '../../src/body/index.js'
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
const DAY_TICKS = 24_000
const NIGHT_START = 13_500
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

function checkAir(kit: CheckKit): void {
  const { bot } = kit.handle
  for (let x = FLOOR.x; x <= FAR_CORNER.x; x++) {
    for (let z = FLOOR.z; z <= FAR_CORNER.z; z++) {
      assert.equal(bot.blockAt(new Vec3(x, FLOOR.y, z))?.name, 'air')
    }
  }
  for (const pos of [FOOT, HEAD, START.floored()]) assert.equal(bot.blockAt(pos)?.name, 'air')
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

interface PlacedRefuge {
  readonly bed: Vec3[]
  floor: boolean
}

async function buildRefuge(kit: CheckKit, placed: PlacedRefuge): Promise<void> {
  const { console: server, clock } = kit.world
  await server.query(`gamemode spectator ${NAME}`)
  await server.query(`execute in minecraft:overworld run tp ${NAME} ${coords(START)}`)
  await withTimeout(kit.handle.bot.waitForChunksToLoad(), CHUNK_LOAD_MS, 'load night fixture')
  await clock.sleep(SETTLE_MS)
  checkAir(kit)
  const fill = await server.query(`fill ${coords(FLOOR)} ${coords(FAR_CORNER)} sea_lantern`)
  placed.floor = /filled/i.test(fill)
  assert(placed.floor, fill)
  for (const [pos, part] of [
    [FOOT, 'foot'],
    [HEAD, 'head'],
  ] as const) {
    const bed = await server.query(`setblock ${coords(pos)} red_bed[facing=east,part=${part}]`)
    assert.match(bed, /^Changed the block/)
    placed.bed.push(pos)
  }
  await server.query(`gamemode survival ${NAME}`)
}

async function removeRefuge(kit: CheckKit, placed: PlacedRefuge): Promise<void> {
  const { console: server, clock } = kit.world
  await server.query(`gamemode spectator ${NAME}`)
  for (const pos of placed.bed) await server.query(`setblock ${coords(pos)} air`)
  if (!placed.floor) return
  await server.query(`fill ${coords(FLOOR)} ${coords(FAR_CORNER)} air`)
  await clock.sleep(SETTLE_MS)
  checkAir(kit)
}

async function restoreWorld(kit: CheckKit, placed: PlacedRefuge, initialTime?: number): Promise<void> {
  try {
    await removeRefuge(kit, placed)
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
  const placed: PlacedRefuge = { bed: [], floor: false }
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
    await buildRefuge(kit, placed)
    const day = await readTime(kit, 'day')
    initialTime = day * DAY_TICKS + (await readTime(kit, 'daytime'))
    for (let night = 0; night < NIGHTS; night++) {
      durations.push(await restOneNight(kit, day + night))
      assert(!died, 'Bot died during the night fixture')
    }
  } finally {
    try {
      await restoreWorld(kit, placed, initialTime)
    } finally {
      bot.removeListener('death', onDeath)
      bot.quit()
      await server.close()
    }
  }
  report('s2-three-night-sleep', { nights: durations.length, durations, died })
}

await main()
