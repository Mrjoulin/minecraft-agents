import { describe, expect, it } from 'vitest'
import type { Strategy, Task } from '../../contracts/index.js'
import { createFacts } from '../../knowledge/index.js'
import { createLlmClient, type LlmSettings, type StubPolicy } from '../../llm/index.js'
import { checkPlanForm, createStrategyMind, diffStrategy, mayRevise } from './strategy.js'

const facts = createFacts('1.21.4')
const GOAL = 'Defeat the Ender Dragon'
const TEAM = ['Bram', 'Lina']

const iron = { op: 'has', who: 'team', item: 'iron_pickaxe', count: 2 } as const

const strategy: Strategy = {
  version: 1,
  goal: GOAL,
  approach: 'Iron tools for everyone first.',
  milestones: [{ id: 'm1', text: 'Iron tools for the team', doneWhen: iron, status: 'active' }],
  assumptions: [],
  risks: [],
  revision: null,
}

const task: Task = {
  id: 't1',
  milestone: 'm1',
  owner: 'Bram',
  objective: 'Bring iron to camp',
  doneWhen: { op: 'has', who: { agent: 'Bram' }, item: 'iron_ingot', count: 3 },
  dependsOn: [],
  deadline: null,
  status: 'assigned',
}

const settings: LlmSettings = {
  mode: 'stub',
  baseUrl: 'http://llm.test/v1',
  model: 'm',
  agentModels: {},
  timeoutMs: 1000,
  apiKey: null,
  cassette: '/nonexistent/tape.jsonl',
  maxCalls: null,
  maxTokens: null,
  ratePerMinute: 1000,
  concurrency: 4,
  stubLatencyMs: 0,
  modelSmall: null,
  modelStrong: null,
}

const reply = {
  thought: 'Iron first.',
  approach: strategy.approach,
  milestones: [{ id: 'm1', text: 'Iron tools for the team', doneWhen: iron, status: 'active' }],
  assumptions: [],
  risks: [],
  tasks: [
    {
      id: 't1',
      milestone: 'm1',
      owner: 'Bram',
      objective: task.objective,
      doneWhen: task.doneWhen,
      dependsOn: [],
      deadline: null,
    },
  ],
}

function stubClient(stub: StubPolicy) {
  const prompts: { system: string; user: string }[] = []
  const llm = createLlmClient({
    settings,
    record: () => ({ t: 0, kind: 'llm' }),
    clock: { now: () => 0, sleep: () => Promise.resolve() },
    stub: (request) => {
      prompts.push({ system: request.system, user: request.user })
      return stub(request)
    },
  })
  return { llm, prompts }
}

describe('checkPlanForm', () => {
  it('accepts a well-formed plan', () => {
    expect(checkPlanForm(strategy, [task], facts, TEAM)).toEqual([])
  })

  it('rejects hallucinated item names in criteria', () => {
    const bad: Strategy = {
      ...strategy,
      milestones: [
        {
          id: 'm1',
          text: 'Iron tools for the team',
          doneWhen: { ...iron, item: 'unobtainium' },
          status: 'active',
        },
      ],
    }
    expect(checkPlanForm(bad, [task], facts, TEAM).join(' ')).toContain('unobtainium')
  })

  it('rejects owners outside the team and unknown milestone refs', () => {
    expect(checkPlanForm(strategy, [{ ...task, owner: 'Ghost' }], facts, TEAM).join(' ')).toMatch(/owner/)
    expect(checkPlanForm(strategy, [{ ...task, milestone: 'm9' }], facts, TEAM).join(' ')).toMatch(
      /milestone/,
    )
  })

  it('rejects duplicate task ids and dependency cycles', () => {
    const dup: Task = { ...task, owner: 'Lina' }
    expect(checkPlanForm(strategy, [task, dup], facts, TEAM).join(' ')).toMatch(/duplicate/)
    const other: Task = { ...task, id: 't2', owner: 'Lina', dependsOn: ['t3'] }
    const third: Task = { ...task, id: 't3', owner: 'Lina', dependsOn: ['t2'] }
    expect(checkPlanForm(strategy, [other, third], facts, TEAM).join(' ')).toMatch(/cycle/)
  })
})

describe('createStrategyMind', () => {
  it('writes version 1 from the goal alone and validates the reply', async () => {
    const { llm, prompts } = stubClient(() => reply)
    const mind = createStrategyMind(llm, facts, `You are "Commander". Goal: ${GOAL}`)
    const draft = await mind.write({
      goal: GOAL,
      team: TEAM,
      strategy: null,
      believed: [],
      observations: [],
      heard: [],
      audits: [],
      beliefs: {},
      reason: null,
    })
    expect(draft.strategy.version).toBe(1)
    expect(draft.strategy.goal).toBe(GOAL)
    expect(draft.tasks.map((t) => t.owner)).toEqual(['Bram'])
    expect(prompts[0]?.user).toContain(GOAL)
    expect(prompts[0]?.user).not.toMatch(/north_wall|sections/)
  })

  it('bumps the version on a revision and retries when the reply breaks form', async () => {
    let calls = 0
    const { llm } = stubClient(() =>
      calls++ === 0
        ? { ...reply, milestones: [{ ...reply.milestones[0], doneWhen: { ...iron, item: 'unobtainium' } }] }
        : reply,
    )
    const mind = createStrategyMind(llm, facts, 'system')
    const draft = await mind.write({
      goal: GOAL,
      team: TEAM,
      strategy,
      believed: ['m1: believed done'],
      observations: [],
      heard: [],
      audits: ['chest audit: iron_pickaxe 2'],
      beliefs: {},
      reason: 'milestone m1 reached',
    })
    expect(draft.strategy.version).toBe(2)
    expect(draft.strategy.revision).toBeNull()
    expect(calls).toBe(2)
  })
})

describe('revision guard and diff', () => {
  const stall = { reason: 'no believed progress', critical: false }
  const death = { reason: 'Bram died', critical: true }

  it('holds non-critical revisions for the anti-thrash interval, critical ones pass', () => {
    expect(mayRevise(0, 1000, stall, 60_000)).toBe(false)
    expect(mayRevise(0, 61_000, stall, 60_000)).toBe(true)
    expect(mayRevise(0, 1000, death, 60_000)).toBe(true)
  })

  it('diffs approach, new and changed milestones; identical versions diff empty', () => {
    expect(diffStrategy(null, strategy)).toEqual([
      { path: 'strategy', before: null, after: { version: 1, approach: strategy.approach } },
    ])
    expect(diffStrategy(strategy, { ...strategy, version: 2 })).toEqual([])
    const revised: Strategy = {
      ...strategy,
      version: 2,
      approach: 'Nether portal instead.',
      milestones: [
        { id: 'm1', text: 'Iron tools for the team', doneWhen: iron, status: 'done' },
        { id: 'm2', text: 'Portal at camp', doneWhen: { ...iron, item: 'obsidian' }, status: 'planned' },
      ],
    }
    expect(diffStrategy(strategy, revised)).toEqual([
      { path: 'approach', before: strategy.approach, after: revised.approach },
      { path: 'milestones.m1.status', before: 'active', after: 'done' },
      { path: 'milestones.m2', before: null, after: { text: 'Portal at camp', status: 'planned' } },
    ])
  })
})
