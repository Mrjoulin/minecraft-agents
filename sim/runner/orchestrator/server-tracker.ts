// Watches the Minecraft server processes a batch starts: samples each one's resident memory and makes
// sure none outlives its run. The runner stops its own server in teardown; this is the second line.
import type { RunServices } from '../types.js'

const KB_PER_MB = 1024
const DEFAULT_SAMPLE_MS = 2_000

/** The system calls the tracker needs, injected so tests need no processes. */
export interface ProcessProbe {
  /** Resident memory of `pid` in kilobytes, or null when the process is gone or unreadable. */
  readonly readRssKb: (pid: number) => Promise<number | null>
  readonly isAlive: (pid: number) => boolean
  readonly kill: (pid: number) => void
}

interface AttemptWatch {
  /** The services to give `runScenario`: the same as the base ones, but server starts are noticed. */
  readonly services: RunServices
  /** Stops sampling and kills any server of this attempt that is still alive. */
  readonly finish: () => Promise<WatchOutcome>
}

interface WatchOutcome {
  readonly peakRssMb: number | null
  /** Pids that were still alive after the run and had to be killed. */
  readonly killed: readonly number[]
}

export interface ServerTracker {
  readonly watch: (base: RunServices) => AttemptWatch
  /** Kills every server process still alive that this tracker saw start (second Ctrl-C). */
  readonly killAll: () => readonly number[]
}

export interface TrackerOptions {
  readonly probe: ProcessProbe
  readonly sampleMs?: number
  /** Schedules `tick` every `ms`; returns the cancel function. Defaults to `setInterval`. */
  readonly every?: (tick: () => void, ms: number) => () => void
}

const everyWithTimer = (tick: () => void, ms: number): (() => void) => {
  const timer = setInterval(tick, ms)
  return () => {
    clearInterval(timer)
  }
}

interface Sampling {
  readonly stop: () => Promise<number | null>
}

/** Reads memory now and on every tick; `stop` reads once more and returns the highest value in MB. */
function startSampling(pid: number, options: Required<TrackerOptions>): Sampling {
  let peakKb: number | null = null
  let inFlight: Promise<void> | null = null
  const sample = (): Promise<void> => {
    inFlight ??= options.probe.readRssKb(pid).then((kb) => {
      if (kb !== null) peakKb = Math.max(peakKb ?? 0, kb)
      inFlight = null
    })
    return inFlight
  }
  void sample()
  const cancel = options.every(() => void sample(), options.sampleMs)
  return {
    stop: async () => {
      cancel()
      await sample()
      return peakKb === null ? null : Math.round((peakKb / KB_PER_MB) * 10) / 10
    },
  }
}

export function createServerTracker(input: TrackerOptions): ServerTracker {
  const options: Required<TrackerOptions> = {
    sampleMs: DEFAULT_SAMPLE_MS,
    every: everyWithTimer,
    ...input,
  }
  const alive = new Set<number>()

  const killLive = (pids: Iterable<number>): number[] => {
    const killed: number[] = []
    for (const pid of pids) {
      if (!options.probe.isAlive(pid)) continue
      options.probe.kill(pid)
      killed.push(pid)
    }
    return killed
  }
  return {
    watch: (base) => {
      const mine = new Map<number, Sampling>()
      const services: RunServices = {
        ...base,
        startServer: async (startOptions) => {
          const started = await base.startServer(startOptions)
          const pid = started.ok ? started.server.pid : undefined
          if (pid !== undefined) {
            alive.add(pid)
            mine.set(pid, startSampling(pid, options))
          }
          return started
        },
      }
      const finish = async (): Promise<WatchOutcome> => {
        const peaks = await Promise.all([...mine.values()].map((s) => s.stop()))
        const known = peaks.filter((p): p is number => p !== null)
        const killed = killLive(mine.keys())
        mine.forEach((_, pid) => alive.delete(pid))
        return { peakRssMb: known.length > 0 ? Math.max(...known) : null, killed }
      }
      return { services, finish }
    },
    killAll: () => {
      const killed = killLive(alive)
      alive.clear()
      return killed
    },
  }
}
