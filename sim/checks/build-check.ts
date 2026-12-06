// One bot crafts planks and builds the whole hut. Usage: npx tsx sim/checks/build-check.ts
import { HUT_SECTIONS } from '../../src/contracts/index.js'
import { setupWorld } from '../../src/gm/index.js'
import { LOGS, PLANKS, createHutBlueprint, describeProgress, hutProgress } from '../../src/knowledge/index.js'
import { CAMP, finish, startCheck } from './check-kit.js'

const LOGS_GIVEN = 20
const PLANKS_WANTED = 72

const kit = await startCheck('Tester')
const { body } = kit.handle
await setupWorld(kit.world, { camp: CAMP, workers: [], commander: 'Tester' })
kit.world.console.run(`give Tester oak_log ${LOGS_GIVEN}`)
await kit.world.clock.sleep(2000)
console.log('planks crafted', await body.craftPlanks(PLANKS_WANTED), 'logs left', body.count(LOGS))
const inventory = kit.handle.bot.inventory.items().map((i) => `${i.name}×${i.count}`)
console.log('inventory after crafting:', inventory.join(', '))
const bp = createHutBlueprint(CAMP.hut)
const started = kit.world.clock.now()
for (const s of HUT_SECTIONS) {
  const r = await body.buildCells(bp.sections[s])
  console.log(s, r, `${Math.round((kit.world.clock.now() - started) / 1000)}s`)
}
console.log(describeProgress(hutProgress(bp, (p) => body.isBuilt(p))), 'planks left', body.count(PLANKS))
await finish(kit)
