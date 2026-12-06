// Opens a 3D viewer on port 3008 from a spot facing the hut's door. Usage: npx tsx sim/checks/look-at-hut.ts
import { startViewer } from '../../src/body/index.js'
import { finish, startCheck } from './check-kit.js'

const VIEWER_PORT = 3008
const VIEW_MS = 90000

const kit = await startCheck('Camera')
kit.world.console.run('tp Camera -435 71 -441')
await kit.world.clock.sleep(2000)
startViewer(kit.handle.bot, VIEWER_PORT, 4)
console.log(`viewer on http://127.0.0.1:${VIEWER_PORT} for ${VIEW_MS / 1000} s`)
await kit.world.clock.sleep(VIEW_MS)
await finish(kit)
