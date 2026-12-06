import { describe, expect, it } from 'vitest'
import { createFakeGame, createFakeServices } from '../__fixtures__/fake-game.js'
import type { ServerStartOptions } from '../types.js'
import { createFakeProcesses } from './__fixtures__/fakes.js'
import { createServerTracker } from './server-tracker.js'

const START: ServerStartOptions = {
  serverFolder: '/x',
  flavour: 'vanilla',
  jarPath: '/x/server.jar',
  logFile: '/x/log',
  ports: { game: 1, rcon: 2 },
  rconPassword: 'not-a-real-password',
  startTimeoutMs: 1,
  stopTimeoutMs: 1,
  signal: new AbortController().signal,
}

function setup(pid: number | undefined) {
  const processes = createFakeProcesses()
  const ticks: (() => void)[] = []
  const tracker = createServerTracker({
    probe: processes,
    every: (tick) => {
      ticks.push(tick)
      return () => undefined
    },
  })
  const base = createFakeServices(createFakeGame())
  const services = {
    ...base,
    startServer: async (o: ServerStartOptions) => {
      const started = await base.startServer(o)
      return started.ok ? { ok: true as const, server: { ...started.server, pid } } : started
    },
  }
  return { processes, ticks, tracker, services }
}

describe('createServerTracker', () => {
  it('reports the highest memory sampled for the servers of an attempt', async () => {
    const { processes, ticks, tracker, services } = setup(500)
    processes.alive.add(500)
    processes.rss.set(500, 512 * 1024)
    const watch = tracker.watch(services)
    await watch.services.startServer(START)
    processes.rss.set(500, 1_024 * 1024)
    ticks.forEach((t) => {
      t()
    })
    processes.rss.set(500, 700 * 1024)
    const outcome = await watch.finish()
    expect(outcome.peakRssMb).toBe(1_024)
    expect(outcome.killed).toEqual([500])
  })
  it('does not kill a server that stopped by itself', async () => {
    const { processes, tracker, services } = setup(501)
    processes.rss.set(501, 2_048)
    const watch = tracker.watch(services)
    await watch.services.startServer(START)
    const outcome = await watch.finish()
    expect(outcome.killed).toEqual([])
    expect(processes.killed).toEqual([])
    expect(outcome.peakRssMb).toBe(2)
  })
  it('has no memory figure when the server reports no pid or cannot be read', async () => {
    const { tracker, services } = setup(undefined)
    const watch = tracker.watch(services)
    await watch.services.startServer(START)
    expect(await watch.finish()).toEqual({ peakRssMb: null, killed: [] })
  })
  it('kills every live server it saw with killAll, and only those', async () => {
    const first = setup(600)
    first.processes.alive.add(600)
    await first.tracker.watch(first.services).services.startServer(START)
    expect(first.tracker.killAll()).toEqual([600])
    expect(first.tracker.killAll()).toEqual([])
    expect(first.processes.alive.has(600)).toBe(false)
  })
})
