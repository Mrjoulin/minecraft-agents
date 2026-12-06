// S0 spike: can a bot place and use a bed in the End to make it explode (the bed tactic vs the dragon)?
// Usage: npx tsx sim/spikes/end-bed.ts
import { Vec3 } from 'vec3'
import { finish } from '../checks/index.js'
import { withTimeout } from '../../src/runtime/index.js'
import { give, report, startSpike } from './spike-kit.js'

const LAND_TIMEOUT_MS = 20000
const SETTLE_MS = 3000
const EXPLOSION_WAIT_MS = 1500
const BED_OFFSET = 3

const kit = await startSpike()
const { bot } = kit.handle
const run = (cmd: string) => kit.world.console.query(cmd)
const difficulty = /is (\w+)/.exec(await run('difficulty'))?.[1]?.toLowerCase() ?? 'peaceful'

async function land() {
  await run('clear Tester')
  await run('effect give Tester slow_falling 60 0 true')
  // Resistance III takes 60 % off, so the explosion shows up as damage without killing the bot.
  await run('effect give Tester resistance 600 2 true')
  await run('execute in minecraft:the_end run tp Tester 40 100 0')
  await withTimeout(
    (async () => {
      while (!bot.game.dimension.endsWith('the_end') || !bot.entity.onGround) await kit.world.clock.sleep(250)
    })(),
    LAND_TIMEOUT_MS,
    'land in the End',
  )
  await kit.world.clock.sleep(SETTLE_MS)
  await run('kill @e[type=ender_dragon]')
}

async function placeAndUseBed() {
  await give(kit, 'white_bed')
  await kit.world.clock.sleep(1000)
  const bed = bot.inventory.items().find((i) => i.name === 'white_bed')
  if (!bed) throw new Error('no bed in inventory')
  await bot.equip(bed, 'hand')
  const feet = bot.entity.position.floored()
  const ground = bot.blockAt(feet.offset(BED_OFFSET, -1, 0))
  if (!ground) throw new Error('no ground next to the bot')
  await bot.lookAt(ground.position.offset(0.5, 1, 0.5))
  await bot.placeBlock(ground, new Vec3(0, 1, 0))
  const placed = bot.findBlock({ matching: (b) => b.name === 'white_bed', maxDistance: 6 })
  if (!placed) throw new Error('bed was not placed')
  const healthBefore = bot.health
  await bot.activateBlock(placed)
  await kit.world.clock.sleep(EXPLOSION_WAIT_MS)
  const stillThere = bot.blockAt(placed.position)?.name === 'white_bed'
  return { placedAt: placed.position, bedGone: !stillThere, healthBefore, healthAfter: bot.health }
}

try {
  await run('difficulty normal')
  await land()
  report('end-bed', { dimension: bot.game.dimension, ...(await placeAndUseBed()) })
} catch (err) {
  report('end-bed', {
    error: err instanceof Error ? err.message : String(err),
    dimension: bot.game.dimension,
  })
} finally {
  await run(`difficulty ${difficulty}`)
  await run('execute in minecraft:overworld run tp Tester -620 120 -620')
}
await finish(kit)
