// The operating-system side of the orchestrator: process memory and liveness, free memory and the
// default parallelism derived from it. Each call has an injectable runner so tests need no real system.
import { execFile } from 'node:child_process'
import os from 'node:os'
import { promisify } from 'node:util'
import type { ProcessProbe } from './server-tracker.js'

const execFileAsync = promisify(execFile)
const EXEC_TIMEOUT_MS = 5_000
const BYTES_PER_MB = 1024 * 1024
/** One run takes about this much of free memory: a server of 1.0–1.5 GB plus the agent process (doc 06 §6.5). */
export const MEMORY_PER_JOB_BYTES = 2.5 * 1024 * BYTES_PER_MB

export type Exec = (command: string, args: readonly string[]) => Promise<string>

const defaultExec: Exec = async (command, args) => {
  const { stdout } = await execFileAsync(command, [...args], { timeout: EXEC_TIMEOUT_MS })
  return stdout
}

/** Resident memory of a process through `ps`; null when `ps` fails because the process is gone. */
export async function readRssKb(pid: number, exec: Exec = defaultExec): Promise<number | null> {
  try {
    const kb = Number((await exec('ps', ['-o', 'rss=', '-p', String(pid)])).trim())
    return Number.isFinite(kb) && kb > 0 ? kb : null
  } catch {
    // `ps` exits with an error for a process that no longer exists, which is the normal end of sampling.
    return null
  }
}

/** True when a signal can be sent to `pid`: signal 0 only checks that the process exists. */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    // EPERM means the process exists but belongs to someone else; ESRCH means it is gone.
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export function createSystemProbe(): ProcessProbe {
  return {
    readRssKb: (pid) => readRssKb(pid),
    isAlive: isProcessAlive,
    kill: (pid) => {
      process.kill(pid, 'SIGKILL')
    },
  }
}

/** Bytes that `vm_stat` calls free, inactive or speculative: memory the system gives back on demand. */
export function parseVmStat(text: string): number | null {
  const pageSize = /page size of (\d+) bytes/.exec(text)?.[1]
  if (!pageSize) return null
  const pages = (label: string): number => Number(new RegExp(`${label}:\\s+(\\d+)`).exec(text)?.[1] ?? 0)
  const available = pages('Pages free') + pages('Pages inactive') + pages('Pages speculative')
  return available * Number(pageSize)
}

/** Memory a new job could use. On macOS `os.freemem()` leaves out reclaimable cache, so `vm_stat` is read. */
export async function readFreeMemoryBytes(
  platform: NodeJS.Platform = process.platform,
  exec: Exec = defaultExec,
  freemem: () => number = os.freemem,
): Promise<number> {
  if (platform === 'darwin') {
    try {
      return parseVmStat(await exec('vm_stat', [])) ?? freemem()
    } catch {
      // vm_stat is a convenience; the OS-reported free memory is a safe lower bound.
      return freemem()
    }
  }
  return freemem()
}

/** About one job per 2.5 GB of free memory, never more than the CPUs, never fewer than one. */
export function defaultParallel(freeBytes: number, cpus: number): number {
  const byMemory = Math.floor(freeBytes / MEMORY_PER_JOB_BYTES)
  return Math.max(1, Math.min(byMemory, cpus))
}

export function bytesToMb(bytes: number): number {
  return Math.round(bytes / BYTES_PER_MB)
}
