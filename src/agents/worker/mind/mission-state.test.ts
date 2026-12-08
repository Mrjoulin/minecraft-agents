import { describe, expect, it } from 'vitest'
import { WorkerPlanSchema, StatusReportSchema, type MissionPacket } from '../../../contracts/index.js'
import {
  markStep,
  nextRound,
  nextStep,
  planLines,
  replan,
  startMission,
  statusReportOf,
  withStatus,
  workerPlanOf,
} from './mission-state.js'

const packet: MissionPacket = {
  id: 'm1',
  from: 'Commander',
  task: {
    id: 't1',
    milestone: 'iron',
    owner: 'Ana',
    objective: 'Make 6 iron ingots',
    doneWhen: { op: 'has', who: 'team', item: 'iron_ingot', count: 6 },
    dependsOn: [],
    deadline: null,
    status: 'assigned',
  },
  constraints: [],
  reportTo: 'Commander',
  rendezvous: null,
  reward: null,
  standing: false,
}
const step = (skill: string) => ({ do: `do ${skill}`, skill, args: {} })

describe('mission state', () => {
  it('runs steps in order and keeps finished steps when it re-plans', () => {
    let s = startMission(packet, [step('a'), step('b'), step('c')])
    expect(nextStep(s)).toBe(0)
    s = markStep(markStep(s, 0, 'done'), 1, 'failed')
    s = replan(s, [step('x'), step('y')], 'b failed: no tool')
    expect(s.version).toBe(2)
    expect(s.steps.map((x) => [x.skill, x.status])).toEqual([
      ['a', 'done'],
      ['x', 'todo'],
      ['y', 'todo'],
    ])
    expect(nextStep(s)).toBe(1)
    expect(planLines(s)[0]).toMatch(/^1\. \[done\] do a/)
  })

  it('derives a valid worker plan and status report', () => {
    let s = startMission(packet, [step('a'), step('b')])
    s = markStep(s, 0, 'done')
    const plan = WorkerPlanSchema.parse(workerPlanOf(replan(s, [step('z')], 'changed'), '5 s'))
    expect(plan).toMatchObject({ task: 't1', version: 2, revision: { reason: 'changed', at: '5 s' } })
    const report = StatusReportSchema.parse(
      statusReportOf(withStatus(s, 'blocked', ['no iron']), ['stone pickaxe']),
    )
    expect(report).toMatchObject({ status: 'blocked', blockers: ['no iron'], needs: ['stone pickaxe'] })
    expect(report.progress).toMatch(/1 of 2 steps done; now: do b/)
  })

  it('still produces a plan document when the worker has no steps', () => {
    const plan = WorkerPlanSchema.parse(workerPlanOf(startMission(packet, []), '0 s'))
    expect(plan.steps).toHaveLength(1)
    expect(nextStep(startMission(packet, []))).toBe(-1)
  })

  it('starts the next round of a standing mission fresh, dropping the finished round', () => {
    let s = startMission(packet, [step('a'), step('b')])
    s = markStep(s, 0, 'done')
    s = withStatus(s, 'blocked', ['stuck'])
    s = replan(s, [step('c')], 'b failed')
    const round = nextRound(s, [step('x'), step('y')], 'next round of a standing mission')
    expect(round.version).toBe(s.version + 1)
    // The finished round is gone: only the new steps remain, all todo, and the counters restart.
    expect(round.steps.map((x) => [x.skill, x.status])).toEqual([
      ['x', 'todo'],
      ['y', 'todo'],
    ])
    expect(round.status).toBe('running')
    expect(round.replans).toBe(0)
    expect(round.blockers).toEqual([])
    expect(round.revisionReason).toBe('next round of a standing mission')
    expect(nextStep(round)).toBe(0)
  })
})
