// S0 spike: do piglins take gold dropped by a bot and give items back that the bot can collect?
// Uses an overworld piglin that cannot zombify, so no Nether trip is needed. Piglins do nothing on
// Peaceful, so the spike switches to Normal and back. Usage: npx tsx sim/spikes/bartering.ts
import { finish } from '../checks/index.js'
import { TEST_AREA, give, placeBot, report, startSpike } from './spike-kit.js'

const INGOTS = 4
const ADMIRE_WAIT_MS = 8000
const COLLECT_RANGE = 1
const TOSS_RANGE = 2
const BACK_OFF = 6

const kit = await startSpike()
const { bot, body } = kit.handle
const run = (cmd: string) => kit.world.console.query(cmd)
await placeBot(kit, TEST_AREA.x - 80, TEST_AREA.z + 80)
await run('kill @e[type=item]')
await give(kit, 'golden_helmet')
await give(kit, 'gold_ingot', INGOTS)
await run('effect give Tester resistance 600 4 true')
const difficulty = /is (\w+)/.exec(await run('difficulty'))?.[1]?.toLowerCase() ?? 'peaceful'
await run('difficulty normal')
await kit.world.clock.sleep(1000)
const helmet = bot.inventory.items().find((i) => i.name === 'golden_helmet')
if (helmet) await bot.equip(helmet, 'head')
await run('kill @e[type=piglin]')
await run(
  'execute at Tester run summon piglin ~ ~ ~3 {IsImmuneToZombification:1b,PersistenceRequired:1b,CanPickUpLoot:1b}',
)
await kit.world.clock.sleep(2000)

const inventory = () =>
  bot.inventory
    .items()
    .reduce<Record<string, number>>((acc, i) => ({ ...acc, [i.name]: (acc[i.name] ?? 0) + i.count }), {})
const before = inventory()
const healthBefore = bot.health
const rounds = []
for (let i = 0; i < INGOTS; i++) {
  const piglin = Object.values(bot.entities).find((e) => e.name === 'piglin')
  const gold = bot.registry.itemsByName.gold_ingot
  if (!piglin || !gold) break
  const at = { x: piglin.position.x, y: piglin.position.y, z: piglin.position.z }
  await body.goNear(at, TOSS_RANGE)
  await bot.lookAt(piglin.position.offset(0, 1, 0))
  await bot.toss(gold.id, null, 1)
  // Step back so the bot does not pick its own ingot up again before the piglin reaches it.
  await body.goNear({ ...at, x: at.x + BACK_OFF }, 1)
  await kit.world.clock.sleep(ADMIRE_WAIT_MS)
  const hands = await run('data get entity @e[type=piglin,limit=1] HandItems')
  await body.goNear({ x: piglin.position.x, y: piglin.position.y, z: piglin.position.z }, COLLECT_RANGE)
  await kit.world.clock.sleep(1500)
  rounds.push({
    round: i + 1,
    goldLeft: inventory().gold_ingot ?? 0,
    piglinHeldGold: hands.includes('gold_ingot'),
  })
}
// Barter loot is thrown towards the player; sweep up every item lying nearby.
await kit.world.clock.sleep(ADMIRE_WAIT_MS)
for (const item of Object.values(bot.entities).filter((e) => e.name === 'item')) {
  await body.goNear({ x: item.position.x, y: item.position.y, z: item.position.z }, 0)
}
await kit.world.clock.sleep(1500)
const after = inventory()
const gained = Object.fromEntries(
  Object.entries(after)
    .filter(([k, v]) => k !== 'gold_ingot' && v > (before[k] ?? 0))
    .map(([k, v]) => [k, v - (before[k] ?? 0)]),
)
await run('kill @e[type=piglin]')
await run(`difficulty ${difficulty}`)
report('bartering', { difficultyBefore: difficulty, rounds, gained, healthLost: healthBefore - bot.health })
await finish(kit)
