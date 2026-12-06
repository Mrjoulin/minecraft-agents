// Shows why idle pathfinder.stop() breaks the next walk, and that setGoal(null) does not.
// Usage: npx tsx sim/checks/stop-latch-check.ts
import { offset } from '../../src/runtime/index.js'
import { finish, startCheck } from './check-kit.js'

const kit = await startCheck('Tester')
const { bot, body } = kit.handle
await kit.world.clock.sleep(1500)
const here = body.position()
if (!here) throw new Error('Tester has no position')
const target = offset({ x: Math.floor(here.x), y: Math.floor(here.y), z: Math.floor(here.z) }, 6, 0, 0)

bot.pathfinder.stop()
console.log(
  'after idle stop():        reached =',
  await body.goNear(target, 1, 10000),
  '|',
  body.lastPathError(),
)
bot.pathfinder.setGoal(null)
console.log('after idle setGoal(null): reached =', await body.goNear(here, 1, 10000))
await finish(kit)
