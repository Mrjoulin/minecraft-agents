// S0 spike: does a thrown eye of ender show up as an entity whose flight points at the stronghold?
// Usage: npx tsx sim/spikes/eye-tracking.ts
import { finish } from '../checks/index.js'
import { TEST_AREA, give, placeBot, report, startSpike } from './spike-kit.js'

const THROWS = 2
const SAMPLE_MS = 100
const FLIGHT_MS = 2500

const kit = await startSpike()
const { bot } = kit.handle
const run = (cmd: string) => kit.world.console.query(cmd)
await placeBot(kit, TEST_AREA.x, TEST_AREA.z + 40)
await give(kit, 'ender_eye', THROWS)
await kit.world.clock.sleep(1000)

const located = /at \[(-?\d+), ~, (-?\d+)\]/.exec(await run('locate structure minecraft:stronghold'))
const stronghold = located ? { x: Number(located[1]), z: Number(located[2]) } : null
const bearing = (dx: number, dz: number) => (Math.atan2(dz, dx) * 180) / Math.PI

async function throwOnce() {
  const eyeItem = bot.inventory.items().find((i) => i.name === 'ender_eye')
  if (!eyeItem) return { seen: false }
  await bot.equip(eyeItem, 'hand')
  const before = new Set(Object.keys(bot.entities))
  bot.activateItem()
  const samples: { x: number; y: number; z: number }[] = []
  for (let t = 0; t < FLIGHT_MS; t += SAMPLE_MS) {
    const eye = Object.entries(bot.entities).find(
      ([id, e]) => !before.has(id) && e.name === 'eye_of_ender',
    )?.[1]
    if (eye) samples.push({ x: eye.position.x, y: eye.position.y, z: eye.position.z })
    await kit.world.clock.sleep(SAMPLE_MS)
  }
  const first = samples[0]
  const last = samples.at(-1)
  if (!first || !last || !stronghold) return { seen: samples.length > 0, samples: samples.length }
  const flown = bearing(last.x - first.x, last.z - first.z)
  const truth = bearing(stronghold.x - first.x, stronghold.z - first.z)
  const error = Math.abs(((flown - truth + 540) % 360) - 180)
  return { seen: true, samples: samples.length, flownDeg: flown, strongholdDeg: truth, errorDeg: error }
}

const results = []
for (let i = 0; i < THROWS; i++) results.push(await throwOnce())
report('eye-tracking', {
  stronghold,
  results,
  eyesLeft: bot.inventory.count(bot.registry.itemsByName.ender_eye?.id ?? 0, null),
})
await finish(kit)
