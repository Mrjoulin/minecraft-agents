import fs from 'node:fs'
import { errorMessage } from '../runtime/index.js'

/** Sends commands to the Minecraft server. Replaced by RCON in task P2. */
export interface ServerConsole {
  run(command: string): void
}

/** Writes commands into the named pipe that scripts/start-server.sh feeds to the server. */
export function createFifoConsole(fifoPath: string): ServerConsole {
  return Object.freeze({
    run(command: string) {
      try {
        fs.appendFileSync(fifoPath, `${command}\n`)
      } catch (err) {
        throw new Error(`Cannot write to server console ${fifoPath}: ${errorMessage(err)}`, {
          cause: err,
        })
      }
    },
  })
}
