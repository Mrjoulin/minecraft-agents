import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { RunOptions } from '../types.js'
import { BatchFileSchema, type BatchFile } from './batch-file.js'
import { createHarness, loadedScenario, reportFor, type Harness } from './__fixtures__/fakes.js'
import { planJobs } from './plan-jobs.js'
import { runBatch, type BatchPlan } from './run-batch.js'

const SERVER_START_FAILURE = 'the server could not bind its port (is it in use?)'

function plan(over: Partial<BatchPlan['args']> = {}, seeds = 4, scenarios = ['alpha']): BatchPlan {
  const jobs = planJobs(
    scenarios.map((id) => loadedScenario(id)),
    ['baseline'],
    Array.from({ length: seeds }, (_, i) => i + 1),
  )
  return {
    jobs,
    args: {
      scenarios,
      suite: null,
      tags: [],
      variants: ['baseline'],
      seeds,
      worlds: [],
      parallel: 2,
      retries: 1,
      flavour: 'vanilla',
      portRange: { from: 26_000, to: 26_999 },
      ...over,
    },
  }
}

function savedBatch(h: Harness, dir: string): BatchFile {
  const text = h.fs.files.get(path.join(dir, 'batch.json'))
  if (text === undefined) throw new Error('batch.json was not written')
  return BatchFileSchema.parse(JSON.parse(text))
}

const pass = (o: RunOptions) => Promise.resolve(reportFor(o, 'passed', 'success predicate'))

describe('runBatch: queue', () => {
  it('never runs more jobs at once than --parallel, and runs all of them', async () => {
    let running = 0
    let peak = 0
    const h = createHarness({
      runScenario: async (o) => {
        running += 1
        peak = Math.max(peak, running)
        await new Promise((resolve) => setTimeout(resolve, 5))
        running -= 1
        return reportFor(o, 'passed')
      },
    })
    const outcome = await runBatch(plan({ parallel: 3 }, 8), h.deps, new AbortController().signal)
    expect(peak).toBe(3)
    expect(outcome.allPassed).toBe(true)
    expect(outcome.batch.jobs).toHaveLength(8)
  })
  it('gives every running job its own ports and frees them when the job ends', async () => {
    const seen: string[] = []
    const live = new Set<string>()
    let clash = false
    const h = createHarness({
      runScenario: async (o) => {
        const pair = [o.ports.game, o.ports.rcon].map(String)
        if (pair.some((p) => live.has(p))) clash = true
        pair.forEach((p) => live.add(p))
        seen.push(...pair)
        await new Promise((resolve) => setTimeout(resolve, 5))
        pair.forEach((p) => live.delete(p))
        return reportFor(o, 'passed')
      },
    })
    await runBatch(plan({ parallel: 4 }, 12), h.deps, new AbortController().signal)
    expect(clash).toBe(false)
    expect(seen.every((p) => Number(p) >= 26_000 && Number(p) <= 26_999)).toBe(true)
    expect((await h.deps.ports.acquire())?.game).toBeDefined()
  })
  it('skips ports that are in use', async () => {
    const used: number[] = []
    const h = createHarness({
      busyPorts: [26_000, 26_001, 26_003],
      runScenario: (o) => {
        used.push(o.ports.game, o.ports.rcon)
        return pass(o)
      },
    })
    await runBatch(plan({ parallel: 1 }, 1), h.deps, new AbortController().signal)
    expect(used).toEqual([26_002, 26_004])
  })
  it('reports a job as an error when no ports are left', async () => {
    const h = createHarness({
      runScenario: pass,
      busyPorts: [26_000, 26_001],
      range: { from: 26_000, to: 26_001 },
    })
    const outcome = await runBatch(plan({}, 1), h.deps, new AbortController().signal)
    expect(outcome.batch.jobs[0]).toMatchObject({ status: 'error', runId: null })
    expect(outcome.allPassed).toBe(false)
  })
})

describe('runBatch: retries', () => {
  it('retries a start-up failure once on fresh ports and then passes', async () => {
    const ports: number[] = []
    const h = createHarness({
      runScenario: (o) => {
        ports.push(o.ports.game)
        return Promise.resolve(
          ports.length === 1 ? reportFor(o, 'error', SERVER_START_FAILURE) : reportFor(o, 'passed'),
        )
      },
    })
    const outcome = await runBatch(plan({ parallel: 1 }, 1), h.deps, new AbortController().signal)
    const [job] = outcome.batch.jobs
    expect(job?.status).toBe('passed')
    expect(job?.attempts.map((a) => a.status)).toEqual(['error', 'passed'])
    expect(job?.attempts[0]?.infrastructure).toBe(true)
    expect(ports[1]).not.toBe(ports[0])
  })
  it('gives up after --retries extra attempts', async () => {
    let calls = 0
    const h = createHarness({
      runScenario: (o) => {
        calls += 1
        return Promise.resolve(reportFor(o, 'error', 'server started but RCON is unreachable: refused'))
      },
    })
    const outcome = await runBatch(plan({ retries: 2 }, 1), h.deps, new AbortController().signal)
    expect(calls).toBe(3)
    expect(outcome.batch.jobs[0]).toMatchObject({ status: 'error' })
  })
  it.each([['failed'], ['timeout']] as const)('never retries a scenario that %s', async (status) => {
    let calls = 0
    const h = createHarness({
      runScenario: (o) => {
        calls += 1
        return Promise.resolve(reportFor(o, status, 'fail predicate'))
      },
    })
    await runBatch(plan({}, 1), h.deps, new AbortController().signal)
    expect(calls).toBe(1)
  })
  it('does not retry an error that is not about the server start', async () => {
    let calls = 0
    const h = createHarness({
      runScenario: (o) => {
        calls += 1
        return Promise.resolve(reportFor(o, 'error', 'skill scenario threw: boom'))
      },
    })
    await runBatch(plan({}, 1), h.deps, new AbortController().signal)
    expect(calls).toBe(1)
  })
  it('records a crash of the runner as an error without stopping the batch', async () => {
    let calls = 0
    const h = createHarness({
      runScenario: (o) => {
        calls += 1
        if (calls === 1) return Promise.reject(new Error('disk full'))
        return pass(o)
      },
    })
    const outcome = await runBatch(plan({ parallel: 1 }, 2), h.deps, new AbortController().signal)
    expect(outcome.batch.jobs.map((j) => j.status)).toEqual(['error', 'passed'])
    expect(outcome.batch.jobs[0]?.reason).toContain('disk full')
  })
})

describe('runBatch: cancellation', () => {
  it('stops starting jobs, lets running ones end as cancelled, and marks the rest', async () => {
    const abort = new AbortController()
    let started = 0
    const h = createHarness({
      runScenario: async (o) => {
        started += 1
        if (started === 2) abort.abort()
        await new Promise((resolve) => setTimeout(resolve, 5))
        return o.signal?.aborted ? reportFor(o, 'cancelled', 'aborted') : reportFor(o, 'passed')
      },
    })
    const outcome = await runBatch(plan({ parallel: 2 }, 6), h.deps, abort.signal)
    expect(started).toBe(2)
    const statuses = outcome.batch.jobs.map((j) => j.status)
    expect(statuses.every((s) => s === 'cancelled')).toBe(true)
    expect(outcome.batch.jobs.filter((j) => j.runId !== null)).toHaveLength(2)
    expect(outcome.batch.status).toBe('cancelled')
    expect(outcome.allPassed).toBe(false)
    expect(outcome.batch.jobs.some((j) => j.status === 'queued' || j.status === 'running')).toBe(false)
  })
  it('shows a cancel during setup as cancelled rather than error', async () => {
    const abort = new AbortController()
    const h = createHarness({
      runScenario: (o) => {
        abort.abort()
        return Promise.resolve(reportFor(o, 'error', 'cancelled while the server started'))
      },
    })
    const outcome = await runBatch(plan({}, 1), h.deps, abort.signal)
    expect(outcome.batch.jobs[0]?.status).toBe('cancelled')
  })
  it('does not retry a start-up failure that happened because of the cancel', async () => {
    const abort = new AbortController()
    let calls = 0
    const h = createHarness({
      runScenario: (o) => {
        calls += 1
        abort.abort()
        return Promise.resolve(reportFor(o, 'error', SERVER_START_FAILURE))
      },
    })
    await runBatch(plan({}, 1), h.deps, abort.signal)
    expect(calls).toBe(1)
  })
  it('kills a server that is still alive when the run returns', async () => {
    const h = createHarness({
      serverPid: 4242,
      runScenario: async (o, services) => {
        await services.startServer({
          serverFolder: '/x',
          flavour: 'vanilla',
          jarPath: '/x/server.jar',
          logFile: '/x/log',
          ports: o.ports,
          rconPassword: 'secret',
          startTimeoutMs: 1,
          stopTimeoutMs: 1,
          signal: new AbortController().signal,
        })
        return reportFor(o, 'cancelled', 'aborted')
      },
    })
    const outcome = await runBatch(plan({}, 1), h.deps, new AbortController().signal)
    expect(h.processes.killed).toEqual([4242])
    expect(outcome.batch.jobs[0]?.reason).toContain('was killed')
  })
})

describe('runBatch: batch.json', () => {
  it('is created before any job runs and updated as jobs change', async () => {
    const seen: { atStart: BatchFile | null } = { atStart: null }
    const h = createHarness({
      runScenario: (o) => {
        seen.atStart ??= (() => {
          const text = [...h.fs.files.entries()].find(([k]) => k.endsWith('batch.json'))?.[1]
          return text === undefined ? null : BatchFileSchema.parse(JSON.parse(text))
        })()
        return pass(o)
      },
    })
    const outcome = await runBatch(plan({ parallel: 1 }, 2), h.deps, new AbortController().signal)
    expect(seen.atStart).not.toBeNull()
    expect(seen.atStart?.status).toBe('running')
    const saved = savedBatch(h, outcome.dir)
    expect(saved).toEqual(outcome.batch)
    expect(saved.status).toBe('finished')
    expect(saved.endedAt).not.toBeNull()
    expect(saved.batchId).toMatch(/^batch-20261206-100000$/)
    expect(saved.jobs.map((j) => [j.id, j.status, j.runId !== null])).toEqual([
      ['job-001', 'passed', true],
      ['job-002', 'passed', true],
    ])
    expect(h.fs.files.has(path.join(outcome.dir, 'batch.json.tmp'))).toBe(false)
  })
  it('records variant, seed, game minutes and the highest server memory', async () => {
    const h = createHarness({ runScenario: pass })
    const outcome = await runBatch(plan({}, 2), h.deps, new AbortController().signal)
    expect(outcome.batch.jobs.map((j) => j.seed)).toEqual([1, 2])
    expect(outcome.batch.jobs[0]).toMatchObject({ variant: 'baseline', gameMinutes: 1.5, wallMs: 30_000 })
    expect(outcome.batch.args.parallel).toBe(2)
    expect(outcome.batch.machine).toEqual({ cpus: 8, freeMemoryMb: 16_000 })
  })
  it('picks a new folder when another batch started in the same second', async () => {
    const h = createHarness({ runScenario: pass })
    const first = await runBatch(plan({}, 1), h.deps, new AbortController().signal)
    const second = await runBatch(plan({}, 1), h.deps, new AbortController().signal)
    expect(first.batch.batchId).toBe('batch-20261206-100000')
    expect(second.batch.batchId).toBe('batch-20261206-100000-2')
  })
  it('reports a failed write as a warning instead of stopping', async () => {
    const h = createHarness({ runScenario: pass })
    const failing = { ...h.deps, fs: { ...h.fs, writeFile: () => Promise.reject(new Error('read-only')) } }
    const outcome = await runBatch(plan({}, 1), failing, new AbortController().signal)
    expect(outcome.allPassed).toBe(true)
    expect(outcome.warnings[0]).toContain('read-only')
  })
})
