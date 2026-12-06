// Queries the server over RCON and prints the replies. Usage: npx tsx sim/checks/rcon-check.ts
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { createServerConsole } from '../../src/gm/index.js'

const COMMANDS = ['list', 'time query daytime', 'locate structure minecraft:stronghold', 'seed']

const config = loadConfig(readProcessEnv())
if (!config.rcon) throw new Error('RCON_PASSWORD is not set; run scripts/configure-server.sh')
const rcon = createServerConsole(config, (command, err) => {
  console.error(`failed: ${command}`, err)
})
for (const command of COMMANDS) {
  const started = Date.now()
  const reply = await rcon.query(command)
  console.log(`${command} → ${reply} (${Date.now() - started} ms)`)
}
await rcon.close()
