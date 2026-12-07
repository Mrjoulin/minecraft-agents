// Local Minecraft Java 1.21.4: npx tsx sim/spikes/s6-three-zombie-check.ts [trials]
import assert from 'node:assert/strict'
import { Vec3 } from 'vec3'
import { fight } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { errorMessage, withTimeout } from '../../src/runtime/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { readNumber, report } from './spike-kit.js'

const BOT = 'S6SquadCheck'
const TAG = 'lane3_s6_three_zombie_check'
const ARENA_MIN = new Vec3(2624, 308, 2624)
const ARENA_MAX = ARENA_MIN.offset(12, 5, 12)
const START = ARENA_MIN.offset(6.5, 1, 6.5)
const SPAWNS = [START.offset(-5, 0, 0), START.offset(0, 0, -5), START.offset(5, 0, 0)]
const GEAR = [
  ['armor.head', 'head', 'iron_helmet'],
  ['armor.chest', 'torso', 'iron_chestplate'],
  ['armor.legs', 'legs', 'iron_leggings'],
  ['armor.feet', 'feet', 'iron_boots'],
  ['weapon.mainhand', 'hand', 'iron_sword'],
  ['weapon.offhand', 'off-hand', 'shield'],
] as const
const LIGHTS = [4, 8].flatMap((x) => [4, 8].map((z) => ARENA_MIN.offset(x, 5, z)))
const DEFAULT_TRIALS = 10
const MIN_ACCEPTANCE_TRIALS = 10
const REQUIRED_RATE = 0.9
const TRIAL_MS = 40_000
const SETUP_MS = 5_000
const LOAD_MS = 15_000
const POLL_MS = 100
const FULL_HEALTH = 20
const FULL_FOOD = 20

const AREA = `x=${ARENA_MIN.x},y=${ARENA_MIN.y},z=${ARENA_MIN.z},dx=12,dy=5,dz=12`
const ZOMBIES = `@e[type=minecraft:zombie,tag=${TAG},${AREA}]`
const coords = ({ x, y, z }: Vec3) => `${x} ${y} ${z}`
const loopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)

type Entity = CheckKit['handle']['bot']['entity']

const query = (kit: CheckKit, command: string) =>
  kit.world.console.query(`execute in minecraft:overworld run ${command}`)

async function zombieCount(kit: CheckKit): Promise<number> {
  const reply = await query(kit, `execute if entity ${ZOMBIES}`)
  if (/test failed/i.test(reply)) return 0
  const count = /count:\s*(\d+)/i.exec(reply)?.[1]
  if (count !== undefined) return Number(count)
  throw new Error(`Could not count the trial zombies: ${reply}`)
}

async function assertNoBystanders(kit: CheckKit): Promise<void> {
  const reply = await query(kit, `execute if entity @a[name=!${BOT},${AREA}]`)
  assert.match(reply, /test failed/i, `The S6 test arena is occupied: ${reply}`)
}

async function relocate(kit: CheckKit): Promise<void> {
  await query(kit, `gamemode spectator ${BOT}`)
  const reply = await query(kit, `tp ${BOT} ${coords(START)} 180 0`)
  assert.match(reply, /teleported/i)
  await withTimeout(kit.handle.bot.waitForChunksToLoad(), LOAD_MS, 'load three-zombie arena')
}

function assertEmpty(kit: CheckKit): void {
  for (let x = ARENA_MIN.x; x <= ARENA_MAX.x; x += 1) {
    for (let y = ARENA_MIN.y; y <= ARENA_MAX.y; y += 1) {
      for (let z = ARENA_MIN.z; z <= ARENA_MAX.z; z += 1) {
        assert.equal(
          kit.handle.bot.blockAt(new Vec3(x, y, z))?.name,
          'air',
          `Arena occupied at ${x} ${y} ${z}`,
        )
      }
    }
  }
}

async function buildArena(kit: CheckKit): Promise<void> {
  const room = await query(kit, `fill ${coords(ARENA_MIN)} ${coords(ARENA_MAX)} minecraft:stone hollow`)
  assert.match(room, /filled/i)
  // The roof removes sunlight and the lights prevent extra hostile spawns inside the room.
  for (const light of LIGHTS) {
    const reply = await query(kit, `setblock ${coords(light)} minecraft:glowstone`)
    assert.match(reply, /changed the block/i)
  }
}

async function cleanActors(kit: CheckKit): Promise<void> {
  if ((await zombieCount(kit)) > 0) {
    const reply = await query(kit, `kill ${ZOMBIES}`)
    assert.equal(await zombieCount(kit), 0, `Tagged zombies remain after cleanup: ${reply}`)
  }
  // Only test equipment, zombie drops, and XP in the reserved, closed arena are cleared.
  for (const type of ['item', 'experience_orb']) {
    await query(kit, `kill @e[type=minecraft:${type},${AREA}]`)
  }
}

async function cleanArena(kit: CheckKit): Promise<void> {
  await relocate(kit)
  await assertNoBystanders(kit)
  try {
    await cleanActors(kit)
    await query(kit, `clear ${BOT}`)
    await query(kit, `effect clear ${BOT}`)
  } finally {
    const volume = `${coords(ARENA_MIN)} ${coords(ARENA_MAX)}`
    await query(kit, `fill ${volume} minecraft:air replace minecraft:glowstone`)
    await query(kit, `fill ${volume} minecraft:air replace minecraft:stone`)
    await kit.world.clock.sleep(POLL_MS)
    assertEmpty(kit)
  }
}

function inArena({ x, y, z }: Vec3): boolean {
  return (
    x > ARENA_MIN.x &&
    x < ARENA_MAX.x &&
    y > ARENA_MIN.y &&
    y < ARENA_MAX.y &&
    z > ARENA_MIN.z &&
    z < ARENA_MAX.z
  )
}

function visibleZombies(kit: CheckKit): Entity[] {
  const { bot } = kit.handle
  return Object.values(bot.entities).filter(
    (entity) => entity.isValid && entity.name === 'zombie' && inArena(entity.position),
  )
}

async function waitForRoster(kit: CheckKit): Promise<Set<number>> {
  const { clock } = kit.world
  const deadline = clock.now() + SETUP_MS
  while (clock.now() < deadline) {
    const visible = visibleZombies(kit)
    if (visible.length === SPAWNS.length) return new Set(visible.map((zombie) => zombie.id))
    await clock.sleep(POLL_MS)
  }
  throw new Error(`Setup expected ${SPAWNS.length} visible zombies and found ${visibleZombies(kit).length}`)
}

async function equipAndHeal(kit: CheckKit): Promise<void> {
  const { bot } = kit.handle
  await query(kit, `clear ${BOT}`)
  await query(kit, `effect clear ${BOT}`)
  await query(kit, `effect give ${BOT} minecraft:instant_health 1 4 true`)
  await query(kit, `effect give ${BOT} minecraft:saturation 1 19 true`)
  for (const [slot, , item] of GEAR) {
    const reply = await query(kit, `item replace entity ${BOT} ${slot} with minecraft:${item}`)
    assert.match(reply, /replaced/i, `Could not equip ${item}: ${reply}`)
  }
  await kit.world.clock.sleep(POLL_MS)
  await query(kit, `effect clear ${BOT}`)
  assert.equal(await readNumber(kit, BOT, 'Health'), FULL_HEALTH, 'Test bot did not start at full health')
  assert.equal(await readNumber(kit, BOT, 'foodLevel'), FULL_FOOD, 'Test bot did not start with full food')
  for (const [, destination, item] of GEAR) {
    assert.equal(bot.inventory.slots[bot.getEquipmentDestSlot(destination)]?.name, item)
  }
}

async function startTrial(kit: CheckKit): Promise<Set<number>> {
  await relocate(kit)
  await assertNoBystanders(kit)
  await cleanActors(kit)
  await equipAndHeal(kit)
  for (const spawn of SPAWNS) {
    const reply = await query(
      kit,
      `summon minecraft:zombie ${coords(spawn)} {PersistenceRequired:1b,Tags:["${TAG}"]}`,
    )
    assert.match(reply, /summoned/i)
  }
  assert.equal(await zombieCount(kit), SPAWNS.length, 'Incorrect number of live, tagged zombies at the start')
  return waitForRoster(kit)
}

function selectTarget(kit: CheckKit, roster: Set<number>, dead: Set<number>): Entity | undefined {
  const { bot } = kit.handle
  return visibleZombies(kit)
    .filter(({ id }) => roster.has(id) && !dead.has(id))
    .sort(
      (a, b) =>
        bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position) ||
        a.id - b.id,
    )[0]
}

async function runFights(kit: CheckKit, roster: Set<number>, dead: Set<number>, signal: AbortSignal) {
  const { bot } = kit.handle
  const { clock, record } = kit.world
  let swings = 0
  let failure: string | null = null
  while (!signal.aborted && dead.size < roster.size) {
    const target = selectTarget(kit, roster, dead)
    if (!target) {
      failure = 'A live trial zombie was no longer visible'
      break
    }
    const result = await fight.run(
      { bot, clock, record, onPathError: () => undefined },
      { id: target.id },
      signal,
    )
    if (!result.ok) {
      failure = `${result.code}: ${result.detail}`
      break
    }
    swings += result.out.swings
  }
  return { swings, failure }
}

async function playTrial(kit: CheckKit, roster: Set<number>) {
  const { bot } = kit.handle
  const { clock } = kit.world
  const dead = new Set<number>()
  const onZombieDeath = ({ id }: Entity) => {
    if (roster.has(id)) dead.add(id)
  }
  const controller = new AbortController()
  const onBotDeath = () => {
    controller.abort('bot_died')
  }
  const timeout = setTimeout(() => {
    controller.abort('trial_timeout')
  }, TRIAL_MS)
  const started = clock.now()
  bot.on('entityDead', onZombieDeath)
  bot.once('death', onBotDeath)
  try {
    const mode = await query(kit, `gamemode survival ${BOT}`)
    assert.match(mode, /survival/i)
    const { swings, failure } = await runFights(kit, roster, dead, controller.signal)
    clearTimeout(timeout)
    const tookMs = clock.now() - started
    const survivors = await zombieCount(kit)
    const health = await readNumber(kit, BOT, 'Health')
    const killed = dead.size
    const reason: unknown = controller.signal.reason
    const won =
      survivors === 0 && killed === roster.size && health !== null && health > 0 && !controller.signal.aborted
    return {
      won,
      killed,
      survivors,
      health,
      swings,
      tookMs,
      reason: won ? null : (reason ?? failure ?? 'Win was not confirmed'),
    }
  } finally {
    clearTimeout(timeout)
    bot.off('entityDead', onZombieDeath)
    bot.off('death', onBotDeath)
  }
}

async function runTrials(kit: CheckKit, trials: number): Promise<number> {
  let wins = 0
  for (let trial = 1; trial <= trials; trial += 1) {
    const roster = await startTrial(kit)
    const result = await playTrial(kit, roster)
    if (result.won) wins += 1
    report('s6-three-zombie-trial', { trial, ...result })
  }
  return wins
}

async function main(): Promise<void> {
  const trials = Number(process.argv[2] ?? DEFAULT_TRIALS)
  assert(Number.isSafeInteger(trials) && trials > 0, 'Trial count must be a positive integer')
  const config = loadConfig(readProcessEnv())
  assert(config.rcon && loopback(config.rcon.host) && loopback(config.mc.host), 'Use the local test server')
  assert.equal(config.mc.version, '1.21.4')
  const kit = await startCheck(BOT)
  let reserved = false
  let wins: number
  try {
    const difficulty = await kit.world.console.query('difficulty')
    assert.match(difficulty, /difficulty is normal/i, `Expected Normal difficulty: ${difficulty}`)
    await relocate(kit)
    await assertNoBystanders(kit)
    assertEmpty(kit)
    reserved = true
    await buildArena(kit)
    wins = await runTrials(kit, trials)
  } finally {
    try {
      if (reserved) await cleanArena(kit)
    } finally {
      kit.handle.bot.quit()
      await kit.world.console.close()
    }
  }
  const winRate = wins / trials
  const ok = trials >= MIN_ACCEPTANCE_TRIALS && winRate >= REQUIRED_RATE
  report('s6-three-zombie', {
    ok,
    wins,
    trials,
    winRate,
    required: REQUIRED_RATE,
    minimumTrials: MIN_ACCEPTANCE_TRIALS,
  })
  if (!ok) process.exitCode = 1
}

try {
  await main()
} catch (error) {
  report('s6-three-zombie', { ok: false, error: errorMessage(error) })
  process.exitCode = 1
}
