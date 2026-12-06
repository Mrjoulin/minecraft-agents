// A bot ~20 blocks north of camp walks back with logs and deposits them. Usage: npx tsx sim/checks/deposit-check.ts
import { LOGS } from '../../src/knowledge/index.js'
import { CAMP, finish, startCheck } from './check-kit.js'

const kit = await startCheck('Tester')
const { body } = kit.handle
const { chest } = CAMP
kit.world.console.run('clear Tester')
kit.world.console.run('give Tester oak_log 5')
kit.world.console.run(
  `execute positioned ${chest.x - 3} 0 ${chest.z - 20} positioned over motion_blocking_no_leaves run tp Tester ~ ~ ~`,
)
await kit.world.clock.sleep(3000)
console.log('start', body.position(), 'logs', body.count(LOGS))
const t = kit.world.clock.now()
const deposited = await body.depositToChest(chest, LOGS, 5)
console.log(
  'deposited',
  deposited,
  'in',
  kit.world.clock.now() - t,
  'ms; end',
  body.position(),
  'pathError',
  body.lastPathError(),
)
await finish(kit)
