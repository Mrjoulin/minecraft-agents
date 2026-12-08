// The Minecraft server as a child process: start it in a run folder, wait until it is ready, talk to it
// over RCON and stop it. This is the adapter; everything that decides lives elsewhere.
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import { connectRcon, createRconConsole } from '../../src/gm/index.js'
import { errorMessage, systemClock, withTimeout } from '../../src/runtime/index.js'
import { checkServerJar } from './server-spec.js'
import type { LogWait, ServerHandle, ServerStart, ServerStartOptions, StopResult } from './types.js'

const DEFAULT_HOST = '127.0.0.1'
const HEAP = '-Xmx2G'
const READY_LINE = /Done \(/
const BIND_FAILURE = /Failed to bind|FAILED TO BIND|Address already in use/i
const LOG_POLL_MS = 200
const RCON_READY_MS = 20_000
const STOP_COMMAND_MS = 10_000
const KILL_WAIT_MS = 10_000
const CLOSE_MS = 5_000

interface ProcessState {
  readonly child: ChildProcess
  readonly exited: Promise<void>
  hasExited: () => boolean
}

function launch(options: ServerStartOptions, logFd: number): ProcessState {
  const args = [HEAP, '-jar', options.jarPath, 'nogui']
  const child = spawn('java', args, { cwd: options.serverFolder, stdio: ['pipe', logFd, logFd] })
  let done = false
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => {
      done = true
      resolve()
    })
    child.once('error', () => {
      done = true
      resolve()
    })
  })
  return { child, exited, hasExited: () => done }
}

function readLog(logFile: string): string {
  try {
    return fs.readFileSync(logFile, 'utf8')
  } catch {
    // The file is created by the spawn a moment before the first read; "no text yet" is the right answer.
    return ''
  }
}

function createLogWaiter(logFile: string, state: ProcessState) {
  return async (pattern: RegExp, timeoutMs: number, signal?: AbortSignal): Promise<LogWait> => {
    const deadline = systemClock.now() + timeoutMs
    for (;;) {
      if (pattern.test(readLog(logFile))) return 'found'
      if (signal?.aborted) return 'aborted'
      if (state.hasExited()) return 'exited'
      if (systemClock.now() >= deadline) return 'timeout'
      await systemClock.sleep(LOG_POLL_MS)
    }
  }
}

async function waitForExit(state: ProcessState, ms: number): Promise<boolean> {
  try {
    await withTimeout(state.exited, ms, 'server exit')
    return true
  } catch {
    // A timeout is the expected "still running" answer here; the caller decides to kill.
    return false
  }
}

function createStop(state: ProcessState, console_: ServerHandle['console'], stopMs: number) {
  return async (): Promise<StopResult> => {
    const notes: string[] = []
    if (!state.hasExited()) {
      try {
        await withTimeout(console_.query('stop'), STOP_COMMAND_MS, 'RCON stop')
      } catch (err) {
        // The server often closes the connection before it answers `stop`.
        notes.push(`stop command: ${errorMessage(err)}`)
      }
    }
    let graceful = await waitForExit(state, stopMs)
    if (!graceful) {
      state.child.kill('SIGKILL')
      notes.push(`server did not stop within ${stopMs} ms; killed`)
      graceful = false
      await waitForExit(state, KILL_WAIT_MS)
    }
    try {
      await withTimeout(console_.close(), CLOSE_MS, 'RCON close')
    } catch (err) {
      notes.push(`rcon close: ${errorMessage(err)}`)
    }
    state.child.stdin?.destroy()
    return { graceful, note: notes.length > 0 ? notes.join('; ') : null }
  }
}

function failureReason(logFile: string, wait: LogWait): string {
  if (BIND_FAILURE.test(readLog(logFile))) return 'the server could not bind its port (is it in use?)'
  if (wait === 'exited') return 'the server exited before it was ready (see server.log)'
  if (wait === 'aborted') return 'cancelled while the server started'
  return 'the server did not become ready in time (see server.log)'
}

/** Starts `java -jar <jar> nogui` in `serverFolder`, log to `logFile`, and connects RCON. */
export async function startServerProcess(options: ServerStartOptions): Promise<ServerStart> {
  const missing = await checkServerJar({ flavour: options.flavour, jarPath: options.jarPath })
  if (missing) return { ok: false, message: missing }
  const spawnedAt = systemClock.now()
  const logFd = fs.openSync(options.logFile, 'a')
  const state = launch(options, logFd)
  fs.closeSync(logFd) // the child holds its own copy
  const waitForLog = createLogWaiter(options.logFile, state)
  const kill = async (): Promise<void> => {
    state.child.kill('SIGKILL')
    await waitForExit(state, KILL_WAIT_MS)
  }
  const wait = await waitForLog(READY_LINE, options.startTimeoutMs, options.signal)
  if (wait !== 'found') {
    await kill()
    return { ok: false, message: failureReason(options.logFile, wait) }
  }
  const startMs = systemClock.now() - spawnedAt
  const rcon = createRconConsole(
    () =>
      connectRcon({
        host: options.host ?? DEFAULT_HOST,
        port: options.ports.rcon,
        password: options.rconPassword,
      }),
    () => undefined, // only `query` is used, which reports its own failures
  )
  try {
    await withTimeout(rcon.ready(), RCON_READY_MS, 'RCON connect')
  } catch (err) {
    await kill()
    return { ok: false, message: `server started but RCON is unreachable: ${errorMessage(err)}` }
  }
  const stop = createStop(state, rcon, options.stopTimeoutMs)
  return {
    ok: true,
    server: Object.freeze({ pid: state.child.pid, startMs, console: rcon, waitForLog, stop }),
  }
}
