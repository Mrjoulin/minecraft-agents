import { describe, expect, it } from 'vitest'
import { defineScenario, type RunResult } from '../../src/contracts/index.js'
import type { Clock } from '../../src/runtime/index.js'
import type {
  LoadedScenario,
  PortAllocator,
  RunOptions,
  RunPorts,
  RunReport,
  RunScenarioFn,
  RunServices,
} from '../runner/index.js'
import {
  createChainRunner,
  createScenarioPlayer,
  type ChainConfig,
  type ScenarioPlayerDeps,
} from './index.js'
import type { Stage } from './chain.js'

const clock: Clock = { now: () => 0, sleep: () => Promise.resolve() }
const noEvents = () => ({ t: 0, kind: 'status' as const })

/** A validated skill scenario with this id. */
function scenarioWith(overrides: { id: string; timeout?: { gameMinutes: number } }): LoadedScenario {
  const scenario = defineScenario({
    kind: 'skill',
    world: 'fake',
    start: { synthetic: { agents: [{ name: 'Tester', at: 'spot', kit: 'oak-logs' }] } },
    team: { commander: null, workers: 0, personas: 'none' },
    success: ({ team }) => team.count('oak_planks') >= 8,
    timeout: { gameMinutes: 2 },
    ...overrides,
  })
  return { scenario, act: null, file: 'fake.ts' }
}

const twoStages: ChainConfig = {
  id: 'fake-chain',
  autonomy: 'L2',
  stages: [
    { id: 'm0', title: 'First', timeoutGameMin: 5, scenario: 'first' },
    { id: 'm1', title: 'Second', timeoutGameMin: 7, scenario: 'second' },
  ],
}

interface PortLog {
  readonly allocator: PortAllocator
  readonly released: { ports: RunPorts; quarantine: boolean }[]
}

function fakePorts(): PortLog {
  const released: PortLog['released'] = []
  let next = 30_000
  return {
    released,
    allocator: {
      acquire: () => {
        next += 2
        return Promise.resolve({ game: next, rcon: next + 1 })
      },
      release: (ports, options) => {
        released.push({ ports, quarantine: options?.quarantine ?? false })
      },
    },
  }
}

function result(over: Partial<RunResult> = {}): RunResult {
  return {
    runId: 'run-1',
    scenario: 'first',
    kind: 'skill',
    variant: 'baseline',
    seed: null,
    world: 'local',
    worldSeed: null,
    status: 'passed',
    reason: 'success predicate',
    startedAt: '2026-01-01T00:00:00.000Z',
    endedAt: '2026-01-01T00:01:00.000Z',
    wallMs: 60_000,
    gameMinutes: 2,
    milestones: [],
    deaths: 0,
    assists: 0,
    checkpoint: 'cp-1',
    ...over,
  }
}

const report = (over: Partial<RunResult> = {}): RunReport => ({
  ok: true,
  result: result(over),
  runDir: '/runs/run-1',
  resultPath: '/runs/run-1/result.json',
  serverStartMs: 1000,
})

function deps(over: Partial<ScenarioPlayerDeps> & { run: RunScenarioFn }): ScenarioPlayerDeps {
  const { run, ...rest } = over
  return {
    runScenario: run,
    loadScenario: (id) => Promise.resolve({ ok: true, loaded: scenarioWith({ id }) }),
    services: {} as RunServices,
    paths: {
      root: '/r',
      runsDir: '/r/runs',
      checkpointsDir: '/r/checkpoints',
      worldsDir: '/r/w',
      scenariosDir: '/r/s',
      serverDir: '/r/server',
    },
    mcVersion: '1.21.4',
    ports: fakePorts().allocator,
    ...rest,
  }
}

const stage: Stage = { id: 'm0', title: 'First', timeoutGameMin: 5, scenario: 'first' }
const first = { index: 0, isLast: false, previous: [] }

describe('scenario player: one stage', () => {
  it('maps a passed run to a reached stage and keeps the run and its checkpoint', async () => {
    const player = createScenarioPlayer(deps({ run: () => Promise.resolve(report({ deaths: 1 })) }))
    const play = await player.play(stage, first)
    expect(play).toMatchObject({ reached: true, assisted: false, deaths: 1, gameMs: 120_000 })
    expect(play.runId).toBe('run-1')
    expect(play.checkpoint).toBe('cp-1')
  })

  it.each(['failed', 'timeout', 'error', 'cancelled'] as const)(
    'does not reach the stage on %s',
    async (status) => {
      const player = createScenarioPlayer(
        deps({ run: () => Promise.resolve(report({ status, reason: 'because' })) }),
      )
      const play = await player.play(stage, first)
      expect(play.reached).toBe(false)
      expect(play.note).toContain(status)
      expect(play.note).toContain('because')
    },
  )

  it('flags a run with a Game Master assist as assisted, even when it passed', async () => {
    const player = createScenarioPlayer(deps({ run: () => Promise.resolve(report({ assists: 2 })) }))
    const play = await player.play(stage, first)
    expect(play).toMatchObject({ reached: true, assisted: true })
    expect(play.note).toContain('2 Game Master assist')
  })

  it('runs the stage with its budget as timeout, the llm mode, the variant and a checkpoint at the end', async () => {
    const seen: RunOptions[] = []
    const player = createScenarioPlayer(
      deps({
        run: (options) => {
          seen.push(options)
          return Promise.resolve(report())
        },
        llm: 'stub',
        variant: 'personas-none',
        seed: 3,
      }),
    )
    await player.play(stage, first)
    const options = seen[0]
    expect(options).toMatchObject({ llm: 'stub', variant: 'personas-none', seed: 3, checkpointAtEnd: true })
    const loaded = options?.scenario as LoadedScenario
    expect(loaded.scenario.timeout.gameMinutes).toBe(5)
    expect(loaded.scenario.id).toBe('first')
  })

  it('saves no checkpoint after the last stage', async () => {
    const seen: RunOptions[] = []
    const player = createScenarioPlayer(
      deps({
        run: (options) => {
          seen.push(options)
          return Promise.resolve(report())
        },
      }),
    )
    await player.play(stage, { ...first, isLast: true })
    expect(seen[0]?.checkpointAtEnd).toBe(false)
  })

  it('starts the next stage from the previous stage checkpoint', async () => {
    const seen: RunOptions[] = []
    const player = createScenarioPlayer(
      deps({
        run: (options) => {
          seen.push(options)
          return Promise.resolve(report())
        },
      }),
    )
    const previous = {
      id: 'm0' as const,
      title: 'First',
      ok: true,
      assisted: false,
      deaths: 0,
      gameMs: 1,
      tookMs: 1,
      note: '',
      runId: 'run-0',
      checkpoint: 'cp-0',
    }
    await player.play({ ...stage, id: 'm1' }, { index: 1, isLast: true, previous: [previous] })
    const loaded = seen[0]?.scenario as LoadedScenario
    expect(loaded.scenario.start).toEqual({ checkpoint: 'cp-0' })
  })

  it('does not start a run when the previous stage left no checkpoint', async () => {
    let runs = 0
    const player = createScenarioPlayer(
      deps({
        run: () => {
          runs += 1
          return Promise.resolve(report())
        },
      }),
    )
    const previous = {
      id: 'm0' as const,
      title: 'First',
      ok: true,
      assisted: true,
      deaths: 0,
      gameMs: 0,
      tookMs: 0,
      note: '',
      runId: null,
      checkpoint: null,
    }
    const play = await player.play({ ...stage, id: 'm1' }, { index: 1, isLast: true, previous: [previous] })
    expect(runs).toBe(0)
    expect(play.reached).toBe(false)
    expect(play.note).toContain('no checkpoint')
  })

  it('reports a scenario that cannot be loaded, and a run that could not begin, as not played', async () => {
    const missing = createScenarioPlayer(
      deps({
        run: () => Promise.resolve(report()),
        loadScenario: () => Promise.resolve({ ok: false, message: 'No scenario "first"' }),
      }),
    )
    expect(await missing.play(stage, first)).toMatchObject({ reached: false, note: 'No scenario "first"' })
    const refused = createScenarioPlayer(
      deps({ run: () => Promise.resolve({ ok: false, message: 'flavour problem' }) }),
    )
    expect(await refused.play(stage, first)).toMatchObject({ reached: false, note: 'flavour problem' })
  })

  it('uses the milestone scenario of the stage id when the stage names none', async () => {
    const ids: string[] = []
    const player = createScenarioPlayer(
      deps({
        run: () => Promise.resolve(report()),
        loadScenario: (id) => {
          ids.push(id)
          return Promise.resolve({ ok: true, loaded: scenarioWith({ id }) })
        },
      }),
    )
    await player.play({ id: 'm3', title: 'Diamonds', timeoutGameMin: 1 }, first)
    expect(ids).toEqual(['m3-diamonds'])
  })

  it('reports no free ports as not played', async () => {
    const player = createScenarioPlayer(
      deps({
        run: () => Promise.resolve(report()),
        ports: { acquire: () => Promise.resolve(null), release: () => undefined },
      }),
    )
    expect((await player.play(stage, first)).note).toContain('no free')
  })
})

describe('scenario player: server start-up trouble', () => {
  it('retries once on other ports and quarantines the ports that failed', async () => {
    const ports = fakePorts()
    let calls = 0
    const player = createScenarioPlayer(
      deps({
        ports: ports.allocator,
        run: () => {
          calls += 1
          return Promise.resolve(
            calls === 1
              ? report({ status: 'error', reason: 'server did not become ready', checkpoint: null })
              : report(),
          )
        },
      }),
    )
    const play = await player.play(stage, first)
    expect(play.reached).toBe(true)
    expect(calls).toBe(2)
    expect(ports.released.map((r) => r.quarantine)).toEqual([true, false])
  })

  it('never retries a scenario that failed on its own', async () => {
    let calls = 0
    const player = createScenarioPlayer(
      deps({
        run: () => {
          calls += 1
          return Promise.resolve(report({ status: 'failed', reason: 'fail predicate' }))
        },
      }),
    )
    await player.play(stage, first)
    expect(calls).toBe(1)
  })
})

describe('scenario player: a chain over a runner that keeps checkpoints', () => {
  /** Stands in for runScenario: remembers saved checkpoints and refuses to start from an unknown one. */
  function checkpointingRunner(starts: RunOptions[], status: RunResult['status'] = 'passed'): RunScenarioFn {
    const saved = new Set<string>()
    return (options) => {
      starts.push(options)
      const { scenario } = options.scenario as LoadedScenario
      if ('checkpoint' in scenario.start && !saved.has(scenario.start.checkpoint))
        return Promise.resolve(report({ status: 'error', reason: 'checkpoint not found' }))
      const checkpoint = options.checkpointAtEnd ? `cp-after-${scenario.id}` : null
      if (checkpoint) saved.add(checkpoint)
      return Promise.resolve(
        report({ runId: `run-${scenario.id}`, scenario: scenario.id, status, checkpoint }),
      )
    }
  }

  const player = (starts: RunOptions[], status?: RunResult['status']) =>
    createScenarioPlayer(deps({ run: checkpointingRunner(starts, status) }))

  it('plays stage one, saves a checkpoint, and starts stage two from it', async () => {
    const starts: RunOptions[] = []
    const runner = createChainRunner({
      config: twoStages,
      player: player(starts),
      record: noEvents,
      clock,
    })
    const chain = await runner.run()

    expect(chain.stages.map((s) => [s.id, s.ok])).toEqual([
      ['m0', true],
      ['m1', true],
    ])
    expect(chain.full).toBe(true)
    const [one, two] = chain.stages
    expect(one?.checkpoint).toBe('cp-after-first')
    expect(two?.checkpoint).toBeNull()
    expect(starts.map((o) => o.checkpointAtEnd)).toEqual([true, false])
    const second = starts[1]?.scenario as LoadedScenario
    expect(second.scenario.start).toEqual({ checkpoint: 'cp-after-first' })
    expect(second.scenario.timeout.gameMinutes).toBe(7)
    expect(chain.stages.map((s) => s.runId)).toEqual(['run-first', 'run-second'])
  })

  it('stops the chain at a stage that times out and keeps the honest note', async () => {
    const chain = await createChainRunner({
      config: twoStages,
      player: player([], 'timeout'),
      record: noEvents,
      clock,
    }).run()
    expect(chain.ok).toBe(false)
    expect(chain.stages).toHaveLength(1)
    expect(chain.stages[0]?.note).toContain('timeout')
    expect(chain.stages[0]?.runId).toBe('run-first')
  })
})
