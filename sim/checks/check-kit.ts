// Shared setup for the manual checks: one test bot, the server console and a run log.
// These checks need a running server (scripts/start-server.sh); scenario tests replace them in task P5.
import { createBotBody, type BotBody } from '../../src/body/index.js'
import { loadConfig, readProcessEnv, type AppConfig } from '../../src/config/index.js'
import { createServerConsole, type WorldDeps } from '../../src/gm/index.js'
import { errorMessage, position, systemClock } from '../../src/runtime/index.js'
import { createRunLog } from '../../src/telemetry/index.js'

export const CAMP = Object.freeze({
  pad: position(-443, 71, -441),
  chest: position(-441, 71, -443),
  fire: position(-444, 71, -440),
  hut: position(-435, 71, -450),
  table: position(-439, 71, -443),
})

export interface CheckKit {
  readonly config: AppConfig
  readonly world: WorldDeps
  readonly handle: BotBody
}

/** Connects a bot called `name` and waits until it has spawned. */
export async function startCheck(name: string): Promise<CheckKit> {
  const config = loadConfig(readProcessEnv())
  const clock = systemClock
  const log = createRunLog({ logDir: config.logDir, clock })
  const serverConsole = createServerConsole(config, (command, err) => {
    console.error(`server command failed: ${command}: ${errorMessage(err)}`)
  })
  await serverConsole.ready()
  const world: WorldDeps = { console: serverConsole, record: log.record, clock }
  const handle = createBotBody(name, { server: config.mc, record: log.record, clock })
  await handle.ready
  return { config, world, handle }
}

export async function finish(kit: CheckKit): Promise<never> {
  kit.handle.bot.quit()
  await kit.world.console.close()
  process.exit(0)
}
