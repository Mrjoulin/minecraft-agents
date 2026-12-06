import { describe, expect, it } from 'vitest'
import { checkEventPayload } from './events.js'
import { DRAGON_GOAL, defineScenario, type ScenarioInput } from './scenario.js'

const milestoneScenario: ScenarioInput = {
  id: 'nether-ingredients',
  kind: 'milestone',
  world: 'seed-fortress-01',
  start: { checkpoint: 'nether-entry' },
  team: { workers: 3 },
  measure: ['blaze_rods_7'],
  success: ({ reached }) => reached('blaze_rods_7'),
  timeout: { gameMinutes: 40 },
}

const task = {
  id: 't1',
  milestone: 'm1',
  owner: 'Odo',
  objective: 'Bring 7 blaze rods',
  doneWhen: { op: 'has', who: { agent: 'Odo' }, item: 'blaze_rod', count: 7 },
  status: 'assigned',
} as const

describe('defineScenario', () => {
  it('fills defaults and keeps predicates callable', () => {
    const s = defineScenario(milestoneScenario)
    expect(s).toMatchObject({ goal: DRAGON_GOAL, llm: 'live', setup: [], tags: [], fail: null, assign: null })
    expect(s.team).toEqual({ commander: 'Commander', workers: 3, personas: 'random' })
    const view = {
      reached: (m: string) => m === 'blaze_rods_7',
      team: { count: () => 0, deaths: 0 },
      gameMinutes: 1,
    }
    expect(s.success(view)).toBe(true)
  })

  it('accepts lower-case tags and rejects others', () => {
    expect(defineScenario({ ...milestoneScenario, tags: ['suite:smoke', 'phase:m5'] }).tags).toEqual([
      'suite:smoke',
      'phase:m5',
    ])
    expect(() => defineScenario({ ...milestoneScenario, tags: ['Suite Smoke'] })).toThrow(/lower-case tag/)
  })

  it('accepts synthetic starts and task scenarios with a packet', () => {
    const s = defineScenario({
      ...milestoneScenario,
      id: 'task-blaze',
      kind: 'task',
      start: { synthetic: { agents: [{ name: 'Odo', at: 'fortress.entrance', kit: 'nether-fighter' }] } },
      team: { commander: null, workers: 1, personas: 'none' },
      assign: { id: 'p1', from: 'Commander', task, reportTo: 'Commander' },
      llm: 'replay',
    })
    expect(s.assign?.task.owner).toBe('Odo')
  })

  it('rejects scenarios that would hand the team a plan or miss required parts', () => {
    expect(() => defineScenario({ ...milestoneScenario, goal: 'Get 7 blaze rods' })).toThrow(/usual goal/)
    expect(() => defineScenario({ ...milestoneScenario, kind: 'task' })).toThrow(/assign/)
    expect(() => defineScenario({ ...milestoneScenario, id: 'Bad Id' })).toThrow(/kebab-case/)
    expect(() => defineScenario({ ...milestoneScenario, success: 'yes' as never })).toThrow(/function/)
  })
})

describe('checkEventPayload', () => {
  it('validates structured kinds and lets free-form kinds through', () => {
    expect(
      checkEventPayload('skill.end', {
        agent: 'Odo',
        skill: 'mine_block',
        ok: false,
        code: 'NO_TOOL',
        took: 3,
      }),
    ).toEqual({
      ok: true,
    })
    const bad = checkEventPayload('skill.end', {
      agent: 'Odo',
      skill: 'mine_block',
      ok: false,
      code: 'OOPS',
      took: 3,
    })
    expect(bad.ok).toBe(false)
    expect(checkEventPayload('milestone', { id: 'blaze_rods_7', gameMs: 1000 })).toEqual({ ok: true })
    expect(checkEventPayload('speech', { anything: true })).toEqual({ ok: true })
  })
})
