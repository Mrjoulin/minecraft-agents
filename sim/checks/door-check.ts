// Commander's finale: crafting table + door in the hut's door gap.
// Usage: npx tsx sim/checks/door-check.ts [x y z]   (where the bot starts; default -441 71 -441)
import { DOOR, createHutBlueprint } from '../../src/knowledge/index.js'
import { CAMP, finish, startCheck } from './check-kit.js'

const kit = await startCheck('Tester')
const start = process.argv[2] ?? '-441 71 -441'
kit.world.console.run('clear Tester')
kit.world.console.run('give Tester oak_log 5')
kit.world.console.run(`tp Tester ${start}`)
await kit.world.clock.sleep(2500)
const t = kit.world.clock.now()
const { door } = createHutBlueprint(CAMP.hut)
const result = await kit.handle.body.craftAndPlaceDoor({ chest: CAMP.chest, table: CAMP.table, door })
console.log(
  'door placed:',
  result.ok,
  result.step,
  'in',
  kit.world.clock.now() - t,
  'ms; door there:',
  kit.handle.body.isBuilt(door.bottom, DOOR),
)
console.log('heap MB', Math.round(process.memoryUsage().heapUsed / 1e6))
await finish(kit)
