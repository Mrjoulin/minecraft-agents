// Local Java 1.21.4: npx tsx sim/spikes/s10-blaze-check.ts /path/to/S7/src/body/index.ts [--recover-rods]
import assert from 'node:assert/strict'
import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Vec3 } from 'vec3'
import { killBlaze } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { failed, type SkillResult } from '../../src/contracts/index.js'
import { errorMessage } from '../../src/runtime/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { report } from './spike-kit.js'

const NAME = 'S10BlazeCheck'
const DIMENSION = 'the_nether'
const TAG = 'lane3_s10_blaze_check'
const MIN = new Vec3(2848, 165, 2824)
const MAX = MIN.offset(16, 5, 6)
const START = MIN.offset(2.5, 1, 3.5)
const TARGET = START.offset(11, 0, 0)
const BOW = 'bow'
const ARROW = 'arrow'
const ROD = 'blaze_rod'
const RECOVER_ARGUMENT = '--recover-rods'
const ROD_TRIALS = 4
const PICKUP_WALK_MS = 5000
const FIXTURE_ITEMS = new Set([BOW, ARROW, ROD])
const ARROWS = 4
const SHELL = 'smooth_stone'
const AIR = 'air'
const POSITION_TOLERANCE = 0.25
const ENTITY_TOLERANCE = 0.5
const MIN_FIRE_DISTANCE = 10
const MAX_FIRE_DISTANCE = 12
const WAIT_MS = 15_000
const DEATH_WAIT_MS = 4000
const POLL_MS = 100
const PROBE = 's10-blaze-ranged'

const IN_BOX = `x=${MIN.x},y=${MIN.y},z=${MIN.z},dx=${MAX.x - MIN.x},dy=${MAX.y - MIN.y},dz=${MAX.z - MIN.z}`
const BLAZE = `@e[type=minecraft:blaze,tag=${TAG},${IN_BOX}]`
const NON_PLAYERS = `@e[type=!minecraft:player,${IN_BOX}]`
const coords = ({ x, y, z }: Vec3) => `${x} ${y} ${z}`
const loopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)
const cells = Array.from({ length: MAX.x - MIN.x + 1 }, (_, x) =>
  Array.from({ length: MAX.y - MIN.y + 1 }, (_, y) =>
    Array.from({ length: MAX.z - MIN.z + 1 }, (_, z) => MIN.offset(x, y, z)),
  ).flat(),
).flat()

type ShootContext = Pick<CheckKit['handle'], 'bot'> & Pick<CheckKit['world'], 'clock'>
interface ShootAdapter {
  run(
    ctx: ShootContext,
    args: { readonly entityId: number },
    signal: AbortSignal,
  ): Promise<SkillResult<unknown>>
}

async function loadShoot(entry: string): Promise<ShootAdapter> {
  assert(
    isAbsolute(entry) && entry.endsWith('/src/body/index.ts'),
    'Pass the absolute path to the trusted S7 body barrel',
  )
  const module: unknown = await import(pathToFileURL(entry).href)
  assert(
    module !== null && typeof module === 'object' && 'shootSkill' in module,
    'The S7 body barrel must export shootSkill',
  )
  const { shootSkill } = module
  assert(
    shootSkill !== null &&
      typeof shootSkill === 'object' &&
      'name' in shootSkill &&
      shootSkill.name === 'shoot' &&
      'run' in shootSkill &&
      typeof shootSkill.run === 'function',
    'The S7 body barrel must expose the shoot skill and its run method',
  )
  // The explicitly supplied local S7 body entry provides this typed run contract across worktrees.
  return shootSkill as ShootAdapter
}

function query(kit: CheckKit, command: string): Promise<string> {
  return kit.world.console.query(`execute in minecraft:${DIMENSION} run ${command}`)
}

async function count(kit: CheckKit, selector: string): Promise<number> {
  const reply = await query(kit, `execute if entity ${selector}`)
  if (/test failed/i.test(reply)) return 0
  const found = /test passed,? count:\s*(\d+)/i.exec(reply)?.[1]
  assert(found, `Unexpected entity count for ${selector}: ${reply}`)
  return Number(found)
}

function emptyPlot(kit: CheckKit): boolean {
  return cells.every((cell) => kit.handle.bot.blockAt(cell, false)?.name === AIR)
}

async function waitFor(kit: CheckKit, condition: () => boolean, label: string): Promise<void> {
  const { clock } = kit.world
  const deadline = clock.now() + WAIT_MS
  while (!condition()) {
    assert(clock.now() < deadline, `Timed out waiting for ${label}`)
    await clock.sleep(POLL_MS)
  }
}

async function reservePlot(kit: CheckKit): Promise<void> {
  const { bot } = kit.handle
  await query(kit, `gamemode spectator ${NAME}`)
  assert.match(await query(kit, `tp ${NAME} ${coords(START)}`), /teleported/i)
  await waitFor(
    kit,
    () =>
      bot.game.dimension === DIMENSION &&
      bot.entity.position.distanceTo(START) <= POSITION_TOLERANCE &&
      cells.every((cell) => !!bot.blockAt(cell, false)),
    'Nether fixture chunks',
  )
  assert(emptyPlot(kit), `Fixture cell already occupied within ${coords(MIN)} to ${coords(MAX)}`)
  assert.equal(await count(kit, NON_PLAYERS), 0, 'Fixture contained a pre-existing non-player entity')
}

async function buildPlot(kit: CheckKit): Promise<void> {
  const { bot } = kit.handle
  const bounds = `${coords(MIN)} ${coords(MAX)}`
  assert.match(await query(kit, `fill ${bounds} minecraft:${SHELL} hollow`), /filled/i)
  const floor = START.floored().offset(0, -1, 0)
  await waitFor(kit, () => bot.blockAt(floor, false)?.name === SHELL, 'temporary chamber floor')
  await query(kit, `gamemode survival ${NAME}`)
  assert.match(await query(kit, `tp ${NAME} ${coords(START)}`), /teleported/i)
  bot.physicsEnabled = true
  await waitFor(
    kit,
    () => bot.game.gameMode === 'survival' && bot.entity.position.distanceTo(START) <= POSITION_TOLERANCE,
    'survival stance',
  )
}

async function spawnBlaze(kit: CheckKit) {
  const { bot } = kit.handle
  const nbt = `{NoAI:1b,NoGravity:1b,PersistenceRequired:1b,Tags:["${TAG}"]}`
  assert.match(await query(kit, `summon minecraft:blaze ${coords(TARGET)} ${nbt}`), /summoned/i)
  assert.equal(await count(kit, BLAZE), 1, 'Expected exactly one tagged blaze')
  const targets = () =>
    Object.values(bot.entities).filter(
      (entity) =>
        entity.isValid && entity.name === 'blaze' && entity.position.distanceTo(TARGET) <= ENTITY_TOLERANCE,
    )
  await waitFor(kit, () => targets().length === 1, 'the selected blaze in the bot view')
  const [target] = targets()
  assert(target, 'The selected blaze disappeared before combat')
  return target
}

async function waitForTagGone(kit: CheckKit): Promise<number> {
  const { clock } = kit.world
  const deadline = clock.now() + DEATH_WAIT_MS
  let remaining = await count(kit, BLAZE)
  while (remaining > 0 && clock.now() < deadline) {
    await clock.sleep(POLL_MS)
    remaining = await count(kit, BLAZE)
  }
  return remaining
}

async function equipRangedKit(kit: CheckKit): Promise<void> {
  const { bot } = kit.handle
  assert.match(await query(kit, `tp ${NAME} ${coords(START)}`), /teleported/i)
  await waitFor(kit, () => bot.entity.position.distanceTo(START) <= POSITION_TOLERANCE, 'ranged stance')
  if (!bot.inventory.items().some((item) => item.name === BOW))
    await query(kit, `give ${NAME} minecraft:${BOW}`)
  await query(kit, `clear ${NAME} minecraft:${ARROW}`)
  await query(kit, `give ${NAME} minecraft:${ARROW} ${ARROWS}`)
  await waitFor(
    kit,
    () =>
      bot.inventory.items().some((item) => item.name === BOW) &&
      bot.inventory.items().some((item) => item.name === ARROW && item.count === ARROWS),
    'ranged kit items',
  )
}

async function inventoryRods(kit: CheckKit): Promise<number> {
  const reply = await query(kit, `clear ${NAME} minecraft:${ROD} 0`)
  if (reply.trim() === `No items were found on player ${NAME}`) return 0
  const count = /^Found (\d+) matching item\(s\) on player S10BlazeCheck\s*$/.exec(reply)?.[1]
  assert(count, `Unexpected inventory count: ${reply}`)
  return Number(count)
}

type Recovery = NonNullable<Parameters<typeof killBlaze.run>[0]['rodRecovery']>

function fixtureRecovery(kit: CheckKit): Recovery {
  const { body } = kit.handle
  return {
    async moveTo(position, signal) {
      signal.throwIfAborted()
      const stop = () => {
        body.stopMoving()
      }
      signal.addEventListener('abort', stop, { once: true })
      try {
        // The probe supplied a closed, flat room. The actual skill still chooses the observed target.
        return await body.goNear(position, 0, PICKUP_WALK_MS)
      } finally {
        signal.removeEventListener('abort', stop)
      }
    },
    stop: () => {
      body.stopMoving()
    },
  }
}

async function checkRangedKill(kit: CheckKit, adapter: ShootAdapter, recover: boolean) {
  const { bot } = kit.handle
  const { clock } = kit.world
  const before = recover ? await inventoryRods(kit) : 0
  await equipRangedKit(kit)
  const target = await spawnBlaze(kit)
  const initialDistance = bot.entity.position.distanceTo(target.position)
  assert(
    initialDistance >= MIN_FIRE_DISTANCE && initialDistance <= MAX_FIRE_DISTANCE,
    `Fixture blaze is ${initialDistance} blocks away`,
  )
  let released = 0
  const result = await killBlaze.run(
    {
      bot,
      clock,
      rodRecovery: recover ? fixtureRecovery(kit) : undefined,
      combat: {
        shoot: async (entityId, signal) => {
          const shot = await adapter.run({ bot, clock }, { entityId }, signal)
          if (shot.ok) released += 1
          return shot
        },
        fight: () => Promise.resolve(failed('NO_TOOL', 'This probe has no melee adapter', 0)),
      },
    },
    { blazeId: target.id },
    new AbortController().signal,
  )
  const taggedAfter = await waitForTagGone(kit)
  assert(
    result.ok,
    `${JSON.stringify(result)}. Released arrows: ${released}; tagged blaze count: ${taggedAfter}`,
  )
  assert.equal(result.out.blazeId, target.id)
  assert(released > 0, 'No S7 bow release completed')
  assert.equal(taggedAfter, 0, 'RCON still counted the tagged blaze after the skill reported death')
  const sample = { initialDistance, released, taggedBefore: 1, taggedAfter, took: result.took }
  if (!recover) return sample
  const loot = result.out.loot
  assert(loot, 'Skill did not return a rod observation receipt')
  assert.equal(
    (await inventoryRods(kit)) - before,
    loot.recoveredRods,
    'Rod receipt must match the independent server inventory change',
  )
  return { ...sample, loot }
}

async function runTrials(kit: CheckKit, adapter: ShootAdapter, recover: boolean) {
  if (!recover) return checkRangedKill(kit, adapter, false)
  const trials: Awaited<ReturnType<typeof checkRangedKill>>[] = []
  for (let trial = 0; trial < ROD_TRIALS; trial += 1) {
    const sample = await checkRangedKill(kit, adapter, true)
    trials.push(sample)
    assert('loot' in sample && sample.loot, 'Recovery receipt is missing')
    if (sample.loot.recoveredRods > 0) return { trials, recoveredRods: sample.loot.recoveredRods }
    assert.equal(sample.loot.observedRods, 0, 'A rod dropped but the bot did not collect it')
  }
  throw new Error(`No rods dropped in ${ROD_TRIALS} confirmed kills: ${JSON.stringify(trials)}`)
}

async function cleanPlot(kit: CheckKit): Promise<void> {
  await query(kit, `gamemode spectator ${NAME}`)
  if ((await count(kit, BLAZE)) > 0) await query(kit, `kill ${BLAZE}`)
  assert.equal(await waitForTagGone(kit), 0, 'Tagged fixture blaze remained during cleanup')
  // The verified empty, enclosed chamber can only contain drops and arrows from this trial.
  for (const type of ['arrow', 'item', 'experience_orb']) {
    await query(kit, `kill @e[type=minecraft:${type},${IN_BOX}]`)
  }
  for (const item of FIXTURE_ITEMS) await query(kit, `clear ${NAME} minecraft:${item}`)
  await query(kit, `fill ${coords(MIN)} ${coords(MAX)} minecraft:air replace minecraft:${SHELL}`)
  await waitFor(kit, () => emptyPlot(kit), 'restored air in the fixture volume')
}

type ProbeOrigin = {
  readonly mode: CheckKit['handle']['bot']['game']['gameMode']
  readonly dimension: CheckKit['handle']['bot']['game']['dimension']
  readonly position: Vec3
  readonly physics: boolean
}

async function closeProbe(kit: CheckKit, original: ProbeOrigin, stationed: boolean): Promise<void> {
  const { bot } = kit.handle
  const { console: server } = kit.world
  try {
    if (stationed) {
      await server.query(
        `execute in minecraft:${original.dimension} run tp ${NAME} ${coords(original.position)}`,
      )
      await server.query(`gamemode ${original.mode} ${NAME}`)
    }
  } finally {
    bot.physicsEnabled = original.physics
    bot.quit()
    await server.close()
  }
}

async function runProbe() {
  const [entry, mode, ...extra] = process.argv.slice(2)
  assert(
    entry && (mode === undefined || mode === RECOVER_ARGUMENT) && extra.length === 0,
    'Pass the trusted S7 body entry and optionally --recover-rods',
  )
  const config = loadConfig(readProcessEnv())
  assert(
    config.rcon && loopback(config.rcon.host) && loopback(config.mc.host),
    'This probe requires local Minecraft and RCON',
  )
  assert.equal(config.mc.version, '1.21.4')
  const adapter = await loadShoot(entry)
  const kit = await startCheck(NAME)
  const { bot } = kit.handle
  const { console: server } = kit.world
  const original = {
    mode: bot.game.gameMode,
    dimension: bot.game.dimension,
    position: bot.entity.position.clone(),
    physics: bot.physicsEnabled,
  }
  let stationed = false
  let reserved = false
  try {
    assert.match(
      await server.query('list'),
      new RegExp(`^There are 1 of a max of \\d+ players online:\\s*${NAME}\\s*$`, 'i'),
      'Run with only the dedicated probe bot connected',
    )
    assert.match(await server.query('difficulty'), /\bnormal\b/i, 'This probe requires Normal difficulty')
    assert(
      bot.inventory.slots.every((item) => !item || !FIXTURE_ITEMS.has(item.name)),
      'Probe account already carries test gear or rods',
    )
    assert(bot.inventory.emptySlotCount() >= 2, 'Probe account needs two empty slots')
    stationed = true
    bot.physicsEnabled = false
    await reservePlot(kit)
    reserved = true
    await buildPlot(kit)
    return await runTrials(kit, adapter, mode === RECOVER_ARGUMENT)
  } finally {
    try {
      if (reserved) await cleanPlot(kit)
    } finally {
      await closeProbe(kit, original, stationed)
    }
  }
}

try {
  report(PROBE, { ok: true, ...(await runProbe()) })
} catch (error) {
  report(PROBE, { ok: false, error: errorMessage(error) })
  process.exitCode = 1
}
