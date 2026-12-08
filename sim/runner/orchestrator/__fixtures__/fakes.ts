// Fakes for the orchestrator's tests: a scripted runScenario, an in-memory file system, a tracker that
// starts no processes and a port probe with a list of busy ports. Nothing here opens a socket.
import type { RunResult, RunStatus } from '../../../../src/contracts/index.js'
import { createFakeClock, scenarioWith } from '../../__fixtures__/fakes.js'
import { createFakeGame, createFakeServices } from '../../__fixtures__/fake-game.js'
import type { LoadedScenario, RunOptions, RunPaths, RunReport } from '../../types.js'
import type { BatchFolderFs, BatchDeps } from '../run-batch.js'
import { createPortAllocator } from '../ports.js'
import { createServerTracker, type ProcessProbe } from '../server-tracker.js'

const FAKE_PATHS: RunPaths = {
  root: '/repo',
  runsDir: '/repo/runs',
  checkpointsDir: '/repo/checkpoints',
  worldsDir: '/repo/worlds',
  scenariosDir: '/repo/scenarios',
  serverDir: '/repo/server',
}

export function loadedScenario(id: string, tags: readonly string[] = []): LoadedScenario {
  const base = scenarioWith({ id, tags: [...tags] }, () => Promise.resolve())
  return { ...base, file: `/repo/scenarios/${id}.ts` }
}

function resultFor(options: RunOptions, status: RunStatus, reason: string, runId?: string): RunResult {
  const id = typeof options.scenario === 'string' ? options.scenario : options.scenario.scenario.id
  return {
    runId: runId ?? `${id}-run-${String(options.ports.game)}`,
    scenario: id,
    kind: 'skill',
    variant: options.variant ?? 'baseline',
    seed: options.seed ?? null,
    world: options.world ?? 'local',
    worldSeed: null,
    status,
    reason,
    startedAt: '2026-12-06T10:00:00.000Z',
    endedAt: '2026-12-06T10:00:30.000Z',
    wallMs: 30_000,
    gameMinutes: 1.5,
    milestones: [],
    deaths: 0,
    assists: 0,
    checkpoint: null,
  }
}

export function reportFor(options: RunOptions, status: RunStatus, reason = 'because'): RunReport {
  return {
    ok: true,
    result: resultFor(options, status, reason),
    runDir: '/repo/runs/x',
    resultPath: '/repo/x',
    serverStartMs: 1_500,
  }
}

interface MemoryFs extends BatchFolderFs {
  readonly files: Map<string, string>
  readonly folders: Set<string>
}

/** A file system in memory; `mkdir` rejects with EEXIST like the real one. */
function createMemoryFs(): MemoryFs {
  const files = new Map<string, string>()
  const folders = new Set<string>()
  return {
    files,
    folders,
    mkdir: (dir) => {
      if (folders.has(dir)) {
        return Promise.reject(Object.assign(new Error('exists'), { code: 'EEXIST' }))
      }
      folders.add(dir)
      return Promise.resolve()
    },
    ensureDir: (dir) => {
      folders.add(dir)
      return Promise.resolve()
    },
    writeFile: (file, text) => {
      files.set(file, text)
      return Promise.resolve()
    },
    rename: (from, to) => {
      const text = files.get(from)
      if (text === undefined) return Promise.reject(new Error(`no ${from}`))
      files.delete(from)
      files.set(to, text)
      return Promise.resolve()
    },
  }
}

export interface FakeProcesses extends ProcessProbe {
  readonly killed: number[]
  readonly alive: Set<number>
  readonly rss: Map<number, number>
}

export function createFakeProcesses(): FakeProcesses {
  const alive = new Set<number>()
  const killed: number[] = []
  const rss = new Map<number, number>()
  return {
    alive,
    killed,
    rss,
    readRssKb: (pid) => Promise.resolve(rss.get(pid) ?? null),
    isAlive: (pid) => alive.has(pid),
    kill: (pid) => {
      killed.push(pid)
      alive.delete(pid)
    },
  }
}

export interface Harness {
  readonly deps: BatchDeps
  readonly fs: MemoryFs
  readonly processes: FakeProcesses
  readonly busyPorts: Set<number>
  readonly changes: { id: string; status: string }[]
}

export interface HarnessOptions {
  readonly runScenario: BatchDeps['runScenario']
  readonly busyPorts?: readonly number[]
  readonly range?: { from: number; to: number }
  /** Process id the fake server reports; the harness marks it alive so the tracker has something to kill. */
  readonly serverPid?: number
}

/** A complete set of batch dependencies around `runScenario`. */
export function createHarness(options: HarnessOptions): Harness {
  const fs = createMemoryFs()
  const processes = createFakeProcesses()
  const busyPorts = new Set(options.busyPorts ?? [])
  const changes: { id: string; status: string }[] = []
  const game = createFakeGame()
  const base = createFakeServices(game)
  const pid = options.serverPid
  if (pid !== undefined) processes.alive.add(pid)
  const services = {
    ...base,
    startServer: (start: Parameters<typeof base.startServer>[0]) =>
      base
        .startServer(start)
        .then((r) => (r.ok && pid !== undefined ? { ...r, server: { ...r.server, pid } } : r)),
  }
  const deps: BatchDeps = {
    runScenario: options.runScenario,
    services,
    paths: FAKE_PATHS,
    mcVersion: '1.21.4',
    clock: createFakeClock(Date.UTC(2026, 11, 6, 10, 0, 0)),
    ports: createPortAllocator(options.range ?? { from: 26_000, to: 26_999 }, (port) =>
      Promise.resolve(!busyPorts.has(port)),
    ),
    tracker: createServerTracker({ probe: processes, every: () => () => undefined }),
    fs,
    machine: { cpus: 8, freeMemoryMb: 16_000 },
    onJobChange: (job) => {
      changes.push({ id: job.id, status: job.status })
    },
  }
  return { deps, fs, processes, busyPorts, changes }
}
