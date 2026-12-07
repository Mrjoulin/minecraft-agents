// S0 follow-up: how hard does a bed explosion in the End hit a player, and the dragon?
// Compares measured damage with the wiki formula. Usage: npx tsx sim/spikes/bed-damage.ts
import { finish } from '../checks/index.js'
import { give, landInEnd, readNumber, report, startSpike } from './spike-kit.js'

const BED_POWER = 5
const PLAYER_DISTANCES = [3, 5, 7] as const
const DRAGON_DISTANCES = [2, 4, 6] as const
/** Yaw that turns the dragon's head towards the bed (+x) or away from it. */
const DRAGON_FACING = { head: 90, tail: -90 } as const
/** How far the bot stands from the bed in the dragon trials, outside the blast (2 × power). */
const DRAGON_TRIAL_STANDOFF = 12
const REACH = 16
/** Fresh ground for each trial: points on a 60-block circle, clear of the obsidian pillars (radius 42). */
const SPOT_RADIUS = 60
const SPOT_STEP_DEG = 25
const EXPLOSION_WAIT_MS = 1000
const BLOCK_SYNC_MS = 3000
const BLOCK_POLL_MS = 100
const SETTLE_MS = 2500
const DRAGON = '@e[type=ender_dragon,limit=1,sort=nearest]'

const kit = await startSpike()
const { bot } = kit.handle
const name = bot.username
const run = (cmd: string) => kit.world.console.query(cmd)

/** Explosion damage to an entity at `distance` with full exposure, before armour and difficulty (Normal). */
function predictedDamage(distance: number) {
  const impact = Math.max(0, 1 - distance / (2 * BED_POWER))
  return impact === 0 ? 0 : ((impact * impact + impact) / 2) * 7 * (2 * BED_POWER) + 1
}

/** The dragon's body reduction: damage / 4 + min(1, damage), unless the head is hit. */
const bodyDamage = (damage: number) => damage / 4 + Math.min(1, damage)

let spotIndex = 0
async function moveToFreshSpot() {
  const angle = ((30 + SPOT_STEP_DEG * spotIndex++) * Math.PI) / 180
  const x = Math.round(SPOT_RADIUS * Math.cos(angle))
  const z = Math.round(SPOT_RADIUS * Math.sin(angle))
  await run(
    `execute in minecraft:the_end positioned ${x} 0 ${z} positioned over motion_blocking run tp ${name} ~ ~ ~ -90 0`,
  )
  await kit.world.clock.sleep(SETTLE_MS)
}

/** The bot's block position as the server sees it; on Paper the bot's own view can lag behind a teleport. */
async function serverFeet() {
  const axis = async (i: number) => Math.floor((await readNumber(kit, name, `Pos[${i}]`)) ?? Number.NaN)
  const [x, y, z] = [await axis(0), await axis(1), await axis(2)]
  if ([x, y, z].some(Number.isNaN)) throw new Error('could not read the bot position over RCON')
  return { x, y, z }
}

/** Waits until the bot's world view shows the block at the given position, or gives up. */
async function waitForBlock(at: { x: number; y: number; z: number }, block: string) {
  const own = bot.entity.position.floored()
  const target = own.offset(at.x - own.x, at.y - own.y, at.z - own.z)
  for (let waited = 0; waited <= BLOCK_SYNC_MS; waited += BLOCK_POLL_MS) {
    const seen = bot.blockAt(target)
    if (seen?.name === block) return seen
    await kit.world.clock.sleep(BLOCK_POLL_MS)
  }
  throw new Error(
    `${block} not seen at ${at.x} ${at.y} ${at.z}: bot sees ${bot.blockAt(target)?.name ?? 'nothing'}`,
  )
}

/** Places a bed `offset` blocks east of the bot (foot first) and lets the bot use it, which explodes it. */
async function popBed(offset: number) {
  const feet = await serverFeet()
  const foot = { ...feet, x: feet.x + offset }
  const at = `execute in minecraft:the_end run setblock`
  await run(`${at} ${foot.x} ${foot.y} ${foot.z} white_bed[facing=east,part=foot]`)
  await run(`${at} ${foot.x + 1} ${foot.y} ${foot.z} white_bed[facing=east,part=head]`)
  const bed = await waitForBlock(foot, 'white_bed')
  // The explosion is centred on the clicked half of the bed.
  const centre = bed.position.offset(0.5, 0.5, 0.5)
  await bot.activateBlock(bed)
  await kit.world.clock.sleep(EXPLOSION_WAIT_MS)
  return centre
}

async function fillHealth() {
  // Health Boost X raises max health to 60, enough to survive a bed 3 blocks away on Normal.
  await run(`effect give ${name} health_boost 600 9 true`)
  await run(`effect give ${name} instant_health 1 5 true`)
  await kit.world.clock.sleep(1000)
}

async function playerTrial(distance: number) {
  await moveToFreshSpot()
  await fillHealth()
  const before = await readNumber(kit, name, 'Health')
  const feet = bot.entity.position.clone()
  const centre = await popBed(distance)
  const after = await readNumber(kit, name, 'Health')
  const actual = centre.distanceTo(feet)
  return {
    trial: 'player',
    distance: Number(actual.toFixed(2)),
    before,
    after,
    damage: before !== null && after !== null ? before - after : null,
    predicted: Number(predictedDamage(actual).toFixed(1)),
  }
}

async function dragonTrial(distance: number, facing: keyof typeof DRAGON_FACING) {
  await moveToFreshSpot()
  await run('kill @e[type=ender_dragon]')
  const x = DRAGON_TRIAL_STANDOFF + 0.5 + distance
  const yaw = DRAGON_FACING[facing]
  await run(`execute at ${name} run summon ender_dragon ~${x} ~1 ~0.5 {NoAI:1b,Rotation:[${yaw}f,0f]}`)
  await kit.world.clock.sleep(1000)
  const before = await readNumber(kit, DRAGON, 'Health')
  await popBed(DRAGON_TRIAL_STANDOFF)
  const after = await readNumber(kit, DRAGON, 'Health')
  const full = predictedDamage(distance)
  return {
    trial: 'dragon',
    facing,
    distance,
    before,
    after,
    damage: before !== null && after !== null ? before - after : null,
    predictedHead: Number(full.toFixed(1)),
    predictedBody: Number(bodyDamage(full).toFixed(1)),
  }
}

const difficulty = /is (\w+)/.exec(await run('difficulty'))?.[1]?.toLowerCase() ?? 'peaceful'
const gameMode = await readNumber(kit, name, 'playerGameType')
try {
  await run('difficulty normal')
  await run(`gamemode survival ${name}`)
  await landInEnd(kit)
  await run(`attribute ${name} minecraft:block_interaction_range base set ${REACH}`)
  await run(`effect give ${name} fire_resistance 600 0 true`)
  await give(kit, 'white_bed')
  const results = []
  for (const d of PLAYER_DISTANCES) results.push(await playerTrial(d))
  for (const d of DRAGON_DISTANCES) {
    for (const facing of ['head', 'tail'] as const) results.push(await dragonTrial(d, facing))
  }
  report('bed-damage', { gameModeBefore: gameMode, results })
} catch (err) {
  report('bed-damage', { gameModeBefore: gameMode, error: err instanceof Error ? err.message : String(err) })
} finally {
  await run('kill @e[type=ender_dragon]')
  await run(`attribute ${name} minecraft:block_interaction_range base reset`)
  await run(`effect clear ${name}`)
  await run(`difficulty ${difficulty}`)
  await run(`execute in minecraft:overworld run tp ${name} -620 120 -620`)
}
await finish(kit)
