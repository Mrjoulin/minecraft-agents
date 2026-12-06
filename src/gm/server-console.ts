// How the Game Master talks to the Minecraft server: RCON (replies come back) or, without an RCON
// password, the console pipe that scripts/start-server.sh reads (no replies).
import fs from 'node:fs'
import { Rcon } from 'rcon-client'
import { errorMessage } from '../runtime/index.js'

const RCON_TIMEOUT_MS = 10_000

export interface ServerConsole {
  /** Sends a command in order without waiting; failures go to `onError`. */
  run(command: string): void
  /** Sends a command and resolves with the server's reply. Only RCON can answer. */
  query(command: string): Promise<string>
  /** Resolves when the server can be reached; rejects with a readable reason otherwise. */
  ready(): Promise<void>
  close(): Promise<void>
}

export interface RconClient {
  send(command: string): Promise<string>
  end(): Promise<void>
}

export interface RconSettings {
  readonly host: string
  readonly port: number
  readonly password: string
}

export type ConsoleErrorHandler = (command: string, err: unknown) => void

/** Writes commands into the named pipe that scripts/start-server.sh feeds to the server. */
export function createFifoConsole(fifoPath: string, onError: ConsoleErrorHandler): ServerConsole {
  const write = (command: string) => {
    fs.appendFileSync(fifoPath, `${command}\n`)
  }
  return Object.freeze({
    run(command: string) {
      try {
        write(command)
      } catch (err) {
        onError(command, err)
      }
    },
    query: () => Promise.reject(new Error('The console pipe cannot return replies; set RCON_PASSWORD')),
    ready: async () => {
      const stat = await fs.promises.stat(fifoPath).catch((err: unknown) => {
        throw new Error(`Server console ${fifoPath} not found; is scripts/start-server.sh running?`, {
          cause: err,
        })
      })
      if (!stat.isFIFO()) throw new Error(`${fifoPath} is not a named pipe`)
    },
    close: () => Promise.resolve(),
  })
}

/** RCON console; connects on first use and sends commands one at a time in call order. */
export function createRconConsole(
  connect: () => Promise<RconClient>,
  onError: ConsoleErrorHandler,
): ServerConsole {
  let client: Promise<RconClient> | null = null
  let tail: Promise<unknown> = Promise.resolve()

  const connection = () => {
    client ??= connect().catch((err: unknown) => {
      client = null
      throw new Error(`Cannot reach the server over RCON: ${errorMessage(err)}`, { cause: err })
    })
    return client
  }

  function query(command: string): Promise<string> {
    const result = tail.then(async () => (await connection()).send(command))
    tail = result.catch(() => undefined)
    return result
  }

  return Object.freeze({
    run(command: string) {
      query(command).catch((err: unknown) => {
        onError(command, err)
      })
    },
    query,
    ready: async () => {
      await query('list')
    },
    close: async () => {
      await tail
      if (client) await (await client).end()
      client = null
    },
  })
}

export function connectRcon({ host, port, password }: RconSettings): Promise<RconClient> {
  return Rcon.connect({ host, port, password, timeout: RCON_TIMEOUT_MS })
}

/** RCON when a password is configured, otherwise the console pipe. */
export function createServerConsole(
  settings: { readonly rcon: RconSettings | null; readonly consoleFifo: string },
  onError: ConsoleErrorHandler,
): ServerConsole {
  const { rcon } = settings
  return rcon
    ? createRconConsole(() => connectRcon(rcon), onError)
    : createFifoConsole(settings.consoleFifo, onError)
}
