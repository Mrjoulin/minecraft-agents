// Prints the blocks around the camp so the chest and campfire land on solid ground.
// Usage: npx tsx sim/checks/inspect-camp.ts
import { Vec3 } from 'vec3'
import { CAMP, finish, startCheck } from './check-kit.js'

const RING = 6
const STEP = 2
const GROUND_Y = 70

const kit = await startCheck('Probe')
const { bot } = kit.handle
await bot.waitForChunksToLoad()
for (const [label, p] of Object.entries({ chest: CAMP.chest, fire: CAMP.fire, pad: CAMP.pad })) {
  const rows = [-1, 0, 1].map((dy) => `${p.y + dy}:${bot.blockAt(new Vec3(p.x, p.y + dy, p.z))?.name ?? '?'}`)
  console.log(label, rows.join(' '))
}
const ring: string[] = []
for (let dx = -RING; dx <= RING; dx += STEP) {
  for (let dz = -RING; dz <= RING; dz += STEP)
    ring.push(bot.blockAt(new Vec3(CAMP.pad.x + dx, GROUND_Y, CAMP.pad.z + dz))?.name[0] ?? '?')
}
console.log(`ground y${GROUND_Y} sample (first letters):`, ring.join(''))
await finish(kit)
