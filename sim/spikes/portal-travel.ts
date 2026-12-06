// S0 spike: can a bot walk through a Nether portal, path-find in the Nether, and come back?
// Usage: npx tsx sim/spikes/portal-travel.ts
import { finish } from '../checks/index.js'
import { offset, withTimeout } from '../../src/runtime/index.js'
import { TEST_AREA, placeBot, report, startSpike } from './spike-kit.js'

const DIMENSION_WAIT_MS = 20000
const WALK_TIMEOUT_MS = 20000
const NETHER_WALK_BLOCKS = 5

const kit = await startSpike()
const { bot, body } = kit.handle
const run = (cmd: string) => kit.world.console.query(cmd)

function waitForDimension(name: string): Promise<number> {
  const started = Date.now()
  return withTimeout(
    new Promise<number>((resolve) => {
      const check = () => {
        if (bot.game.dimension.endsWith(name)) {
          bot.off('spawn', check)
          resolve(Date.now() - started)
        }
      }
      bot.on('spawn', check)
    }),
    DIMENSION_WAIT_MS,
    `reach ${name}`,
  )
}

/** Walks onto the portal block; reaching it is not checked because the dimension change ends the walk. */
async function walkInto(x: number, y: number, z: number) {
  const reached = await body.goNear({ x, y, z }, 0, WALK_TIMEOUT_MS)
  if (!reached) console.log(`walk into portal ended early: ${body.lastPathError()}`)
}

async function step(label: string, fn: () => Promise<unknown>) {
  try {
    return { step: label, ok: true, value: await fn() }
  } catch (err) {
    return { step: label, ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

await placeBot(kit, TEST_AREA.x - 40, TEST_AREA.z)
await run('effect give Tester fire_resistance 600 0 true')
await run('effect give Tester resistance 600 4 true')
// A 4x5 obsidian frame three blocks south of the bot, lit with fire.
await run('execute at Tester run fill ~1 ~-1 ~3 ~4 ~3 ~3 obsidian')
await run('execute at Tester run fill ~2 ~ ~3 ~3 ~2 ~3 air')
await run('execute at Tester run setblock ~2 ~ ~3 fire')
await kit.world.clock.sleep(1500)
const feet = bot.entity.position.floored()
const portal = offset(feet, 2, 0, 3)

const results = [
  await step('portal lit', () =>
    Promise.resolve(bot.blockAt(bot.entity.position.floored().offset(2, 0, 3))?.name),
  ),
  await step('enter nether', async () => {
    const arrival = waitForDimension('the_nether')
    await walkInto(portal.x, portal.y, portal.z)
    return { ms: await arrival, dimension: bot.game.dimension }
  }),
  await step('walk in nether', async () => {
    await kit.world.clock.sleep(3000)
    const here = body.position()
    if (!here) throw new Error('no position')
    return body.goNear(offset(here, NETHER_WALK_BLOCKS, 0, 0), 1, WALK_TIMEOUT_MS)
  }),
  await step('return to overworld', async () => {
    const back = bot.findBlock({ matching: (b) => b.name === 'nether_portal', maxDistance: 16 })
    if (!back) throw new Error('no nether-side portal in sight')
    const arrival = waitForDimension('overworld')
    await walkInto(back.position.x, back.position.y, back.position.z)
    return { ms: await arrival, dimension: bot.game.dimension }
  }),
]
report('portal-travel', { results })
await finish(kit)
