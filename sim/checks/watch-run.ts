// Watches a running scenario live: joins an observer bot to the run's server and serves the
// prismarine 3D chase view at http://127.0.0.1:3007.
// Usage: npx tsx sim/checks/watch-run.ts runs/<run-id> [view-ms]
// Reads the run's game/RCON ports and its RCON password from that run's server.properties.
/* eslint-disable no-restricted-properties -- entry point: the per-run ports live in the run folder;
   startCheck() consumes them through src/config, which only the process environment can feed. */
import fs from 'node:fs'
import path from 'node:path'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { startViewer } from '../../src/body/index.js'
import { CAMP, finish, startCheck } from './check-kit.js'

const DEFAULT_VIEW_MS = 30 * 60_000

const viewerPort = loadConfig(readProcessEnv()).viewerPort
const viewMs = Number(process.argv[3] ?? DEFAULT_VIEW_MS)

const runDir = path.resolve(process.argv[2] ?? '')
const props = fs.readFileSync(path.join(runDir, 'server', 'server.properties'), 'utf8')
const value = (key: string): string => {
  const line = props.split('\n').find((l) => l.startsWith(`${key}=`))
  if (!line) throw new Error(`${key} not found in ${runDir}/server/server.properties`)
  return line.slice(key.length + 1)
}
process.env.MC_HOST = '127.0.0.1'
process.env.MC_PORT = value('server-port')
process.env.RCON_PORT = value('rcon.port')
process.env.RCON_PASSWORD = value('rcon.password')

const kit = await startCheck('Observer')
const { x, y, z } = CAMP.pad
kit.world.console.run(`tp Observer ${x} ${y} ${z}`)
await kit.world.clock.sleep(2000)
startViewer(kit.handle.bot, viewerPort, 6)
console.log(`viewer on http://127.0.0.1:${viewerPort} for ${Math.round(viewMs / 1000)} s`)
await kit.world.clock.sleep(viewMs)
await finish(kit)
