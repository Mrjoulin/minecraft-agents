// Starts a throwaway vanilla server that generates one template world. Ports, world folder and
// RCON password are explicit, so a build never touches the live server's world or console.
import fs, { type WriteStream } from 'node:fs'
import fsp from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { connectRcon, createRconConsole, type ServerConsole } from '../../src/gm/index.js'
import { errorMessage, systemClock, withTimeout } from '../../src/runtime/index.js'

const START_TIMEOUT_MS = 180_000
const READY_POLL_MS = 500
const STOP_TIMEOUT_MS = 60_000
const FORCED_KILL_TIMEOUT_MS = 10_000
const MAX_HEAP_MB = 2048

export interface WorldServerOptions {
  readonly serverDir: string
  readonly jarPath: string
  /** Decimal text: Minecraft seeds are 64-bit and overflow JS numbers. */
  readonly seed: string
  readonly gamePort: number
  readonly rconPort: number
}

export interface WorldServer {
  readonly console: ServerConsole
  readonly logFile: string
  /** Stops the server through RCON and waits for the process to exit. */
  stop(): Promise<void>
}

export interface ServerPropertiesOptions {
  /** Decimal text: Minecraft seeds are 64-bit and overflow JS numbers. */
  readonly seed: string
  readonly gamePort: number
  readonly rconPort: number
  readonly rconPassword: string
}

/** The lean test profile plus the seed; RCON is the only command channel this server needs. */
export function renderServerProperties(options: ServerPropertiesOptions): string {
  return (
    [
      'level-name=world',
      `level-seed=${options.seed}`,
      'generate-structures=true',
      'allow-nether=true',
      'online-mode=false',
      'server-ip=127.0.0.1',
      `server-port=${options.gamePort}`,
      'enable-rcon=true',
      `rcon.port=${options.rconPort}`,
      `rcon.password=${options.rconPassword}`,
      'broadcast-rcon-to-ops=false',
      'enable-status=false',
      'view-distance=6',
      'simulation-distance=6',
      'spawn-protection=0',
      'max-players=1',
      'difficulty=normal',
      // Pre-generation can hold one tick for several seconds; the watchdog would kill the build.
      'max-tick-time=-1',
      'motd=P4 world template builder',
    ].join('\n') + '\n'
  )
}

function canListen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => {
      resolve(false)
    })
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
      server.close(() => {
        resolve(true)
      })
    })
  })
}

async function assertPortsFree(ports: readonly number[]): Promise<void> {
  const busy: number[] = []
  for (const port of ports) {
    if (!(await canListen(port))) busy.push(port)
  }
  if (busy.length > 0) {
    throw new Error(`Ports already in use: ${busy.join(', ')}; stop the other server or pass other ports`)
  }
}

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && 'code' in err
}

async function logTail(file: string, lines = 20): Promise<string> {
  try {
    const raw = await fsp.readFile(file, 'utf8')
    return raw.split('\n').slice(-lines).join('\n')
  } catch (err) {
    if (isErrnoException(err) && err.code === 'ENOENT') return ''
    throw err
  }
}

function waitForExit(child: ChildProcess, ms: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true)
  return new Promise((resolve) => {
    const onExit = () => {
      clearTimeout(timer)
      resolve(true)
    }
    const timer = setTimeout(() => {
      child.off('exit', onExit)
      resolve(false)
    }, ms)
    child.once('exit', onExit)
  })
}

async function waitUntilReady(
  console: ServerConsole,
  child: ChildProcess,
  spawnError: () => Error | null,
): Promise<void> {
  for (;;) {
    const failed = spawnError()
    if (failed) throw failed
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`server exited before RCON answered (code ${child.exitCode ?? 'unknown'})`)
    }
    try {
      await console.query('list')
      return
    } catch {
      // The RCON listener refuses connections until the world has loaded; retry until the timeout.
      await systemClock.sleep(READY_POLL_MS)
    }
  }
}

/** Starts a fresh server in `serverDir`; resolves once RCON answers. */
export async function startWorldServer(options: WorldServerOptions): Promise<WorldServer> {
  const rconPassword = await writeServerConfig(options.serverDir, options)
  await assertPortsFree([options.gamePort, options.rconPort])
  const launched = launchServer(options.serverDir, options.jarPath)
  const console = createRconConsole(
    () => connectRcon({ host: '127.0.0.1', port: options.rconPort, password: rconPassword }),
    // stop() closes the connection before the reply arrives; the exit wait below decides success.
    () => undefined,
  )
  try {
    await withTimeout(
      waitUntilReady(console, launched.child, launched.spawnError),
      START_TIMEOUT_MS,
      `server start on RCON port ${options.rconPort}`,
    )
  } catch (err) {
    launched.child.kill()
    await Promise.allSettled([console.close(), waitForExit(launched.child, FORCED_KILL_TIMEOUT_MS)])
    launched.log.end()
    const tail = await logTail(launched.logFile)
    throw new Error(`${errorMessage(err)}. Server log ${launched.logFile}:\n${tail}`, { cause: err })
  }

  return {
    console,
    logFile: launched.logFile,
    stop: async () => {
      console.run('stop')
      const stopped = await waitForExit(launched.child, STOP_TIMEOUT_MS)
      if (!stopped) {
        launched.child.kill()
        await waitForExit(launched.child, FORCED_KILL_TIMEOUT_MS)
      }
      await console.close()
      launched.log.end()
    },
  }
}

interface LaunchedServer {
  readonly child: ChildProcess
  readonly log: WriteStream
  readonly logFile: string
  readonly spawnError: () => Error | null
}

async function writeServerConfig(serverDir: string, options: WorldServerOptions): Promise<string> {
  await fsp.mkdir(serverDir, { recursive: true })
  await fsp.writeFile(path.join(serverDir, 'eula.txt'), 'eula=true\n')
  const rconPassword = randomBytes(24).toString('hex')
  await fsp.writeFile(
    path.join(serverDir, 'server.properties'),
    renderServerProperties({
      seed: options.seed,
      gamePort: options.gamePort,
      rconPort: options.rconPort,
      rconPassword,
    }),
    { mode: 0o600 },
  )
  return rconPassword
}

function launchServer(serverDir: string, jarPath: string): LaunchedServer {
  const logFile = path.join(serverDir, 'server.log')
  const log = fs.createWriteStream(logFile, { flags: 'a' })
  const child = spawn('java', [`-Xmx${MAX_HEAP_MB}M`, '-jar', jarPath, 'nogui'], {
    cwd: serverDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let spawnError: Error | null = null
  child.once('error', (err) => {
    spawnError = err
  })
  child.stdout.pipe(log)
  child.stderr.pipe(log)
  return { child, log, logFile, spawnError: () => spawnError }
}
