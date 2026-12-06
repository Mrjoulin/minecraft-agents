import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createFakeGame,
  createFakeServices,
  createTestLayout,
  type FakeGame,
  type TestLayout,
} from './__fixtures__/fake-game.js'
import { scenarioWith } from './__fixtures__/fakes.js'
import { runScenario } from './run-scenario.js'
import { createDefaultServices } from './services.js'
import {
  bindInvoker,
  detectSkillCapability,
  SKILL_UNAVAILABLE,
  SkillUnavailableError,
  unavailableSkillInvoker,
  type SkillInvocation,
  type SkillInvoker,
} from './skill-invoker.js'
import type { RunServices, SkillAct } from './types.js'

const signal = new AbortController().signal

describe('the default skill invoker', () => {
  it('answers "not available yet" as a typed failure', async () => {
    const result = await unavailableSkillInvoker.invokeSkill('Miner', 'mine_block', {}, signal)
    expect(result).toMatchObject({ ok: false, code: SKILL_UNAVAILABLE })
  })
  it('is turned into a thrown error by the bound call, which names the skill', async () => {
    const call = bindInvoker(unavailableSkillInvoker, signal)
    await expect(call('Miner', 'mine_block')).rejects.toBeInstanceOf(SkillUnavailableError)
    await expect(call('Miner', 'mine_block')).rejects.toThrow(/"mine_block" is not available yet/)
  })
})

describe('the body capability adapter', () => {
  it('requires both named-skill operations on the connected handle', () => {
    const executeSkill = vi.fn()
    const hasSkill = vi.fn<(name: string) => boolean>()
    expect(detectSkillCapability({})).toBeUndefined()
    expect(detectSkillCapability({ executeSkill })).toBeUndefined()
    expect(detectSkillCapability({ hasSkill })).toBeUndefined()
    const complete = { hasSkill, executeSkill }
    expect(detectSkillCapability(complete)).toBe(complete)
  })

  it('returns SKILL_UNAVAILABLE for an unregistered name without executing it', async () => {
    const hasSkill = vi.fn<(name: string) => boolean>().mockReturnValue(false)
    const executeSkill = vi.fn()
    const invoker = createDefaultServices().createSkillInvoker({}, [
      { name: 'Tester', skillAccess: { hasSkill, executeSkill } },
    ])

    const result = await invoker.invokeSkill('Tester', 'missing', {}, signal)
    if (result.ok) throw new Error('Expected the unknown skill to be unavailable')
    expect(result.code).toBe(SKILL_UNAVAILABLE)
    expect(result.detail).toMatch(/not registered/)
    expect(hasSkill).toHaveBeenCalledExactlyOnceWith('missing')
    expect(executeSkill).not.toHaveBeenCalled()
  })
})

describe('bindInvoker', () => {
  it('passes the agent, name, args and signal and returns the invoker result', async () => {
    const seen: unknown[][] = []
    const failure: SkillInvocation = { ok: false, code: 'NO_PATH', detail: 'blocked', took: 3 }
    const invoker: SkillInvoker = {
      invokeSkill: (agent, name, args, s) => {
        seen.push([agent, name, args, s])
        return Promise.resolve(failure)
      },
    }
    const result = await bindInvoker(invoker, signal)('Miner', 'go_to', { x: 1 })
    expect(result).toBe(failure)
    expect(seen).toEqual([['Miner', 'go_to', { x: 1 }, signal]])
  })
  it('defaults the arguments to an empty object', async () => {
    const args: unknown[] = []
    const invoker: SkillInvoker = {
      invokeSkill: (_a, _n, a) => {
        args.push(a)
        return Promise.resolve({ ok: true, out: 1, took: 1 })
      },
    }
    await bindInvoker(invoker, signal)('Miner', 'eat')
    expect(args).toEqual([{}])
  })
})

describe('a skill scenario that calls a skill', () => {
  let layout: TestLayout
  let game: FakeGame
  beforeEach(async () => {
    layout = await createTestLayout()
    game = createFakeGame()
  })
  afterEach(async () => {
    await layout.cleanup()
  })

  const callsSkill: SkillAct = async ({ invokeSkill }) => {
    await invokeSkill('Tester', 'craft', { item: 'oak_planks' })
  }
  const options = () => ({
    scenario: scenarioWith({}, callsSkill),
    ports: { game: 25700, rcon: 25701 },
    paths: layout.paths,
    mcVersion: '1.21.4',
    limits: { actStopMs: 20 },
  })

  it('ends as an error that says the skill is not available yet', async () => {
    const report = await runScenario(options(), createFakeServices(game))
    if (!report.ok) throw new Error(report.message)
    expect(report.result.status).toBe('error')
    expect(report.result.reason).toMatch(/skill "craft" is not available yet/)
  })
  it('runs a registered skill on the connected agent through the default services', async () => {
    const args = { count: 8 }
    const result = { ok: true as const, out: 8, took: 2 }
    const hasSkill = vi.fn((name: string) => name === 'craft_planks')
    const executeSkill = vi.fn<
      (name: string, args: unknown, options: { signal: AbortSignal }) => Promise<typeof result>
    >(() => {
      game.items.set('oak_planks', 8)
      return Promise.resolve(result)
    })
    const services = createFakeServices(game)
    const connectAgents: RunServices['connectAgents'] = async (input) => {
      const connected = await services.connectAgents(input)
      if (!connected.ok) return connected
      return {
        ...connected,
        agents: connected.agents.map((agent) => ({ ...agent, skillAccess: { hasSkill, executeSkill } })),
      }
    }
    let observedSignal: AbortSignal | undefined
    const scenario = scenarioWith({}, async ({ invokeSkill, signal: actSignal }) => {
      observedSignal = actSignal
      expect(await invokeSkill('Tester', 'craft_planks', args)).toBe(result)
    })
    const report = await runScenario({ ...options(), scenario }, { ...services, connectAgents })

    if (!report.ok) throw new Error(report.message)
    expect(report.result.status).toBe('passed')
    expect(hasSkill).toHaveBeenCalledExactlyOnceWith('craft_planks')
    expect(executeSkill).toHaveBeenCalledExactlyOnceWith('craft_planks', args, { signal: observedSignal })
    expect(executeSkill.mock.calls[0]?.[2].signal).toBe(observedSignal)
  })

  it('runs the skill the services provide', async () => {
    const calls: string[] = []
    const services = createFakeServices(game, {
      createSkillInvoker: () => ({
        invokeSkill: async (agent, name) => {
          calls.push(`${agent}:${name}`)
          await Promise.resolve()
          game.items.set('oak_planks', 8)
          return { ok: true, out: null, took: 1 }
        },
      }),
    })
    const report = await runScenario(options(), services)
    if (!report.ok) throw new Error(report.message)
    expect(report.result.status).toBe('passed')
    expect(calls).toEqual(['Tester:craft'])
  })
})
