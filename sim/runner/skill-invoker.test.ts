import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createFakeGame,
  createFakeServices,
  createTestLayout,
  type FakeGame,
  type TestLayout,
} from './__fixtures__/fake-game.js'
import { scenarioWith } from './__fixtures__/fakes.js'
import { runScenario } from './run-scenario.js'
import {
  bindInvoker,
  SKILL_UNAVAILABLE,
  SkillUnavailableError,
  unavailableSkillInvoker,
  type SkillInvocation,
  type SkillInvoker,
} from './skill-invoker.js'
import type { SkillAct } from './types.js'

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
