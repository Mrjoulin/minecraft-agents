import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RunResultSchema, type RunEvent, type RunRequest } from '../../src/contracts/index.js'
import {
  createFakeGame,
  createFakeServices,
  createTestLayout,
  type FakeGame,
  type TestLayout,
} from './__fixtures__/fake-game.js'
import { scenarioWith } from './__fixtures__/fakes.js'
import { runScenario } from './run-scenario.js'
import { TEAM_RUNS_UNAVAILABLE } from './services.js'
import type { LoadedScenario, RunOptions, RunReport, SkillAct } from './types.js'

let layout: TestLayout
let game: FakeGame
beforeEach(async () => {
  layout = await createTestLayout()
  game = createFakeGame()
})
afterEach(async () => {
  await layout.cleanup()
})

const givePlanks: SkillAct = async ({ rcon }) => {
  await rcon.query('give Tester minecraft:oak_planks 8')
}

function options(scenario: string | LoadedScenario, over: Partial<RunOptions> = {}): RunOptions {
  return {
    scenario,
    ports: { game: 25700, rcon: 25701 },
    paths: layout.paths,
    mcVersion: '1.21.4',
    limits: { actStopMs: 20 },
    ...over,
  }
}

async function readEvents(runDir: string): Promise<RunEvent[]> {
  const text = await fs.readFile(path.join(runDir, 'events.jsonl'), 'utf8')
  return text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as RunEvent)
}

function reported(report: RunReport) {
  if (!report.ok) throw new Error(report.message)
  return report
}

describe('runScenario: skill scenarios', () => {
  it('passes, and leaves the contract files behind', async () => {
    const report = reported(
      await runScenario(options(scenarioWith({}, givePlanks)), createFakeServices(game)),
    )
    expect(report.result.status).toBe('passed')
    expect(RunResultSchema.parse(JSON.parse(await fs.readFile(report.resultPath, 'utf8')))).toEqual(
      report.result,
    )
    const events = await readEvents(report.runDir)
    expect(events.map((e) => e.kind)).toContain('run.start')
    expect(events.at(-1)).toMatchObject({ kind: 'run.end', status: 'passed' })
    expect(events[0]).toMatchObject({ scenarioKind: 'skill', variant: 'baseline', seed: null })
    expect(events.some((e) => e.kind === 'status' && e.scope === 'run')).toBe(true)
  })
  it('starts the server in the run folder with the given ports and a fresh password', async () => {
    reported(await runScenario(options(scenarioWith({}, givePlanks)), createFakeServices(game)))
    const started = game.state.started
    expect(started?.ports).toEqual({ game: 25700, rcon: 25701 })
    expect(started?.rconPassword).not.toBe('template')
    expect(started?.serverFolder.endsWith(path.join('server'))).toBe(true)
  })
  it('places the agent, applies the kit and base rules before the scenario setup', async () => {
    const scenario = scenarioWith({ setup: ['say hello'] }, givePlanks)
    reported(await runScenario(options(scenario), createFakeServices(game)))
    const sent = game.console.sent
    const at = (needle: string) => sent.findIndex((c) => c.includes(needle))
    expect(at('difficulty normal')).toBeGreaterThanOrEqual(0)
    expect(at('difficulty normal')).toBeLessThan(at(' tp Tester'))
    expect(at(' tp Tester')).toBeLessThan(at('give Tester minecraft:oak_log 4'))
    expect(at('give Tester minecraft:oak_log 4')).toBeLessThan(at('say hello'))
  })
  it('closes agents, stops the server and deletes the world clone', async () => {
    const report = reported(
      await runScenario(options(scenarioWith({}, givePlanks)), createFakeServices(game)),
    )
    expect(game.state.closed).toEqual(['Tester'])
    expect(game.state.stopped).toBe(true)
    await expect(fs.access(path.join(report.runDir, 'server'))).rejects.toThrow()
  })
  it('keeps the server folder when asked', async () => {
    const report = reported(
      await runScenario(
        options(scenarioWith({}, givePlanks), { keepServer: true }),
        createFakeServices(game),
      ),
    )
    expect(await fs.readFile(path.join(report.runDir, 'server', 'world', 'level.dat'), 'utf8')).toBe('level')
    expect(await fs.readFile(path.join(report.runDir, 'server', 'eula.txt'), 'utf8')).toBe('eula=true\n')
  })
  it('records variant and seed', async () => {
    const report = reported(
      await runScenario(
        options(scenarioWith({}, givePlanks), { variant: 'fast', seed: 3 }),
        createFakeServices(game),
      ),
    )
    expect(report.result).toMatchObject({ variant: 'fast', seed: 3 })
  })
  it('times out on game time', async () => {
    const report = reported(
      await runScenario(
        options(scenarioWith({}, () => new Promise(() => undefined))),
        createFakeServices(game),
      ),
    )
    expect(report.result).toMatchObject({ status: 'timeout', reason: 'game-time timeout' })
    expect(report.result.gameMinutes).toBeGreaterThanOrEqual(2)
  })
  it('fails on the fail predicate and counts deaths', async () => {
    const act: SkillAct = () => {
      game.state.deaths = 1
      return new Promise(() => undefined)
    }
    const report = reported(await runScenario(options(scenarioWith({}, act)), createFakeServices(game)))
    expect(report.result).toMatchObject({ status: 'failed', reason: 'fail predicate', deaths: 1 })
    expect((await readEvents(report.runDir)).some((e) => e.kind === 'death' && e.agent === 'Tester')).toBe(
      true,
    )
  })
  it('fails when act returns and the predicate stays false', async () => {
    const report = reported(
      await runScenario(options(scenarioWith({}, () => Promise.resolve())), createFakeServices(game)),
    )
    expect(report.result.status).toBe('failed')
    expect(report.result.reason).toContain('act finished')
  })
  it('ends in error when act throws', async () => {
    const act: SkillAct = () => Promise.reject(new Error('boom'))
    const report = reported(await runScenario(options(scenarioWith({}, act)), createFakeServices(game)))
    expect(report.result).toMatchObject({ status: 'error', reason: 'skill scenario threw: boom' })
  })
  it('cancels when the signal aborts', async () => {
    const abort = new AbortController()
    game.onTime = (call) => {
      if (call === 2) abort.abort()
    }
    const report = reported(
      await runScenario(
        options(
          scenarioWith({}, () => new Promise(() => undefined)),
          { signal: abort.signal },
        ),
        createFakeServices(game),
      ),
    )
    expect(report.result.status).toBe('cancelled')
    expect(game.state.stopped).toBe(true)
  })
})

describe('runScenario: measuring', () => {
  it('records milestones from the measurer and lets predicates read them', async () => {
    const scenario = scenarioWith(
      { measure: ['m1'], success: ({ reached }) => reached('m1') },
      () => new Promise(() => undefined),
    )
    const measurer = {
      poll: () => Promise.resolve([{ id: 'm1', gameMs: 1234 }]),
    }
    const report = reported(await runScenario(options(scenario), createFakeServices(game, { measurer })))
    expect(report.result.status).toBe('passed')
    expect(report.result.milestones).toEqual([{ id: 'm1', gameMs: 1234 }])
    expect((await readEvents(report.runDir)).some((e) => e.kind === 'milestone' && e.gameMs === 1234)).toBe(
      true,
    )
  })
  it('only trusts a verdict once the predicate has the counts it asked for', async () => {
    // fail fires when the plank count is below 1: with unfetched counts reading 0 it would fire wrongly.
    const scenario = scenarioWith(
      {
        fail: ({ team }) => team.count('oak_planks') < 1,
        success: ({ team }) => team.count('oak_planks') >= 8,
      },
      givePlanks,
    )
    game.items.set('oak_planks', 1)
    const report = reported(await runScenario(options(scenario), createFakeServices(game)))
    expect(report.result.status).toBe('passed')
  })
})

describe('runScenario: requests', () => {
  async function dropRequest(kind: RunRequest['kind']): Promise<void> {
    const [runId] = await fs.readdir(layout.paths.runsDir)
    const file = path.join(layout.paths.runsDir, runId ?? '', 'requests', `${Date.now()}-${kind}.json`)
    await fs.writeFile(file, JSON.stringify({ kind, at: new Date().toISOString() }))
  }

  it('stops the run on a stop request', async () => {
    game.onTime = async (call) => {
      if (call === 2) await dropRequest('stop')
    }
    const report = reported(
      await runScenario(
        options(scenarioWith({}, () => new Promise(() => undefined))),
        createFakeServices(game),
      ),
    )
    expect(report.result).toMatchObject({ status: 'cancelled', reason: 'stop requested' })
    expect(await fs.readdir(path.join(report.runDir, 'requests'))).toEqual([])
  })
  it('captures a checkpoint on request and reports it in the result', async () => {
    game.onTime = async (call) => {
      if (call === 2) await dropRequest('checkpoint')
    }
    const report = reported(
      await runScenario(options(scenarioWith({}, givePlanksLater(game))), createFakeServices(game)),
    )
    expect(report.result.status).toBe('passed')
    expect(report.result.checkpoint).toMatch(/-manual-1$/)
    const dir = path.join(layout.paths.checkpointsDir, report.result.checkpoint ?? '')
    expect(await fs.readFile(path.join(dir, 'world', 'level.dat'), 'utf8')).toBe('level')
  })
  it('captures a checkpoint at the end when asked', async () => {
    const report = reported(
      await runScenario(
        options(scenarioWith({}, givePlanks), { checkpointAtEnd: true }),
        createFakeServices(game),
      ),
    )
    expect(report.result.checkpoint).not.toBeNull()
    const checkpoint = JSON.parse(
      await fs.readFile(
        path.join(layout.paths.checkpointsDir, report.result.checkpoint ?? '', 'checkpoint.json'),
        'utf8',
      ),
    ) as { inventories: Record<string, Record<string, number>> }
    expect(checkpoint.inventories.Tester).toMatchObject({ oak_planks: 8 })
  })
})

/** Gives the planks only after a few polls, so a request can arrive first. */
function givePlanksLater(fake: FakeGame): SkillAct {
  return async ({ rcon }) => {
    while (fake.state.ticks < 1000 + 5 * 200) await new Promise((r) => setImmediate(r))
    await rcon.query('give Tester minecraft:oak_planks 8')
  }
}

describe('runScenario: starting from a checkpoint', () => {
  it('restores the world and agent state and takes agent names from the checkpoint', async () => {
    const first = reported(
      await runScenario(
        options(scenarioWith({}, givePlanks), { checkpointAtEnd: true }),
        createFakeServices(game),
      ),
    )
    const restored: string[] = []
    const services = createFakeServices(createFakeGame(), {
      agentState: {
        capture: () => Promise.resolve(),
        restore: (d) => Promise.resolve(void restored.push(d)),
      },
    })
    const checkpointId = first.result.checkpoint ?? ''
    const second = scenarioWith({ start: { checkpoint: checkpointId }, id: 'from-checkpoint' }, () =>
      Promise.resolve(),
    )
    const report = reported(await runScenario(options(second, { keepServer: true }), services))
    expect(restored).toEqual([path.join(layout.paths.checkpointsDir, checkpointId, 'agents')])
    expect(report.result.reason).toContain('act finished')
    expect(await fs.readFile(path.join(report.runDir, 'server', 'world', 'level.dat'), 'utf8')).toBe('level')
  })
  it('reports an unknown checkpoint as an error run', async () => {
    const scenario = scenarioWith({ start: { checkpoint: 'nope' } }, givePlanks)
    const report = reported(await runScenario(options(scenario), createFakeServices(game)))
    expect(report.result.status).toBe('error')
    expect(report.result.reason).toContain('Checkpoint "nope"')
  })
})

describe('runScenario: problems', () => {
  it('turns team scenarios into an error while the agent runtime is missing', async () => {
    const team = scenarioWith({
      id: 'team-one',
      kind: 'milestone',
      team: { commander: 'Commander', workers: 1, personas: 'random' },
    })
    const report = reported(await runScenario(options(team), createFakeServices(game)))
    expect(report.result).toMatchObject({ status: 'error', reason: TEAM_RUNS_UNAVAILABLE })
    expect(game.state.stopped).toBe(true)
  })
  it('runs a team launched by the launcher and starts its minds', async () => {
    let started = false
    const team = scenarioWith({
      id: 'team-one',
      kind: 'milestone',
      team: { commander: 'Commander', workers: 1, personas: 'random' },
      success: () => started,
    })
    const cassettes: string[] = []
    const teamLauncher = {
      launch: (ctx: { cassette: string }) => {
        cassettes.push(ctx.cassette)
        return Promise.resolve({
          ok: true as const,
          session: {
            names: ['Tester'],
            start: () => {
              started = true
            },
            close: () => Promise.resolve(),
          },
        })
      },
    }
    const report = reported(await runScenario(options(team), createFakeServices(game, { teamLauncher })))
    expect(report.result.status).toBe('passed')
    // A team run records its LLM replies next to its events, so it can be replayed.
    expect(cassettes[0]).toMatch(/llm-cassette\.jsonl$/)
  })
  it('puts the cause a team body reported on the death event', async () => {
    const team = scenarioWith({
      id: 'team-one',
      kind: 'milestone',
      team: { commander: 'Commander', workers: 1, personas: 'random' },
    })
    const teamLauncher = {
      launch: () =>
        Promise.resolve({
          ok: true as const,
          session: {
            names: ['Tester'],
            deathCause: (agent: string) => (agent === 'Tester' ? 'skeleton shot from 14 blocks' : null),
            start: () => {
              game.state.deaths = 1
            },
            close: () => Promise.resolve(),
          },
        }),
    }
    const report = reported(await runScenario(options(team), createFakeServices(game, { teamLauncher })))
    expect(report.result).toMatchObject({ status: 'failed', deaths: 1 })
    const death = (await readEvents(report.runDir)).find((e) => e.kind === 'death')
    expect(death).toMatchObject({ agent: 'Tester', cause: 'skeleton shot from 14 blocks' })
  })
  it('reports a server that does not start', async () => {
    const services = createFakeServices(game, {
      startServer: () => Promise.resolve({ ok: false, message: 'port in use' }),
    })
    const report = reported(await runScenario(options(scenarioWith({}, givePlanks)), services))
    expect(report.result).toMatchObject({ status: 'error', reason: 'port in use' })
  })
  it('reports agents that cannot join', async () => {
    const services = createFakeServices(game, {
      connectAgents: () => Promise.resolve({ ok: false, message: 'Tester could not join' }),
    })
    const report = reported(await runScenario(options(scenarioWith({}, givePlanks)), services))
    expect(report.result).toMatchObject({ status: 'error', reason: 'Tester could not join' })
    expect(game.state.stopped).toBe(true)
  })
  it('reports unknown places and kits before starting a server', async () => {
    const place = scenarioWith(
      {
        start: { synthetic: { agents: [{ name: 'Tester', at: 'moon', kit: null }] } },
      },
      givePlanks,
    )
    const report = reported(await runScenario(options(place), createFakeServices(game)))
    expect(report.result.reason).toContain('Unknown place "moon"')
    expect(game.state.started).toBeNull()
  })
  it('reports a setup command the server rejects', async () => {
    const bad = scenarioWith({ setup: ['nonsense'] }, givePlanks)
    const rejecting = createFakeGame()
    const base = rejecting.console.query.bind(rejecting.console)
    Object.assign(rejecting.console, {
      query: (c: string) =>
        c === 'nonsense' ? Promise.resolve('Unknown or incomplete command <--[HERE]') : base(c),
    })
    const report = reported(await runScenario(options(bad), createFakeServices(rejecting)))
    expect(report.result.status).toBe('error')
    expect(report.result.reason).toContain('"nonsense"')
  })
  it('ends in error when the server stops answering', async () => {
    game.console.query = (c: string) =>
      c === 'time query gametime' && game.state.ticks > 1000
        ? Promise.reject(new Error('socket closed'))
        : Promise.resolve(c === 'time query gametime' ? 'The time is 1000' : '')
    game.state.ticks = 1001
    const report = reported(
      await runScenario(options(scenarioWith({}, givePlanks)), createFakeServices(game)),
    )
    expect(report.result.status).toBe('error')
  })
  it('returns a message when the scenario cannot be found', async () => {
    const report = await runScenario(options('no-such-scenario'), createFakeServices(game))
    expect(report.ok).toBe(false)
  })
})
