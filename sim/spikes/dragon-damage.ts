// S0 spike: can a Mineflayer bot damage the Ender Dragon (a multi-part entity) with plain attacks?
// Usage: npx tsx sim/spikes/dragon-damage.ts
import { finish } from '../checks/index.js'
import { TEST_AREA, give, placeBot, readNumber, report, startSpike } from './spike-kit.js'

const HITS = 6
const HIT_GAP_MS = 700
const DRAGON = '@e[type=ender_dragon,limit=1,sort=nearest]'

const kit = await startSpike()
const { bot } = kit.handle
const run = (cmd: string) => kit.world.console.query(cmd)
await placeBot(kit, TEST_AREA.x, TEST_AREA.z)
await give(kit, 'netherite_sword')
await run('effect give Tester resistance 600 4 true')
await run('kill @e[type=ender_dragon]')
await run('execute at Tester run summon ender_dragon ^ ^1 ^4 {NoAI:1b}')
await kit.world.clock.sleep(1500)
const sword = bot.inventory.items().find((i) => i.name === 'netherite_sword')
if (sword) await bot.equip(sword, 'hand')

type Entity = typeof bot.entity
const found = Object.values(bot.entities).find((e) => e.name === 'ender_dragon')
if (!found) throw new Error('No dragon entity visible to the bot')
const dragon: Entity = found
/** The dragon seen through another entity id (the server numbers its parts right after it). */
const withId = (id: number): Entity => Object.assign(Object.create(dragon) as Entity, { id })

async function hitAll(target: Entity, label: string) {
  const before = await readNumber(kit, DRAGON, 'Health')
  for (let i = 0; i < HITS; i++) {
    bot.attack(target)
    await kit.world.clock.sleep(HIT_GAP_MS)
  }
  const after = await readNumber(kit, DRAGON, 'Health')
  return { label, before, after, damaged: before !== null && after !== null && after < before }
}

const results = [await hitAll(dragon, 'main entity id')]
// Dragon parts get the ids right after the main entity on the server (head first).
results.push(await hitAll(withId(dragon.id + 1), 'part id +1 (head)'))
results.push(await hitAll(withId(dragon.id + 3), 'part id +3 (body)'))
await run('kill @e[type=ender_dragon]')
report('dragon-damage', { distance: dragon.position.distanceTo(bot.entity.position), results })
await finish(kit)
