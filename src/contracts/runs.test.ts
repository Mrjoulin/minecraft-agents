import { describe, expect, it } from 'vitest'
import { checkEventPayload } from './events.js'
import { CheckpointSchema, RunRequestSchema, RunResultSchema } from './runs.js'

const result = {
  runId: 'skill-door-0001',
  scenario: 'skill-door',
  kind: 'skill',
  status: 'passed',
  reason: 'success predicate',
  startedAt: '2026-12-06T10:00:00.000Z',
  endedAt: '2026-12-06T10:02:00.000Z',
  wallMs: 120000,
  gameMinutes: 2,
}

describe('run files', () => {
  it('fills defaults in a result', () => {
    const parsed = RunResultSchema.parse(result)
    expect(parsed).toMatchObject({ variant: 'baseline', seed: null, milestones: [], assists: 0 })
  })

  it('rejects run ids that are not safe file names', () => {
    expect(RunResultSchema.safeParse({ ...result, runId: '../escape' }).success).toBe(false)
  })

  it('accepts stop and checkpoint requests only', () => {
    expect(RunRequestSchema.safeParse({ kind: 'stop', at: result.startedAt }).success).toBe(true)
    expect(RunRequestSchema.safeParse({ kind: 'delete', at: result.startedAt }).success).toBe(false)
  })

  it('describes a checkpoint with inventories per agent', () => {
    const checkpoint = {
      id: 'iron-age-01',
      milestone: 'M2',
      sourceRun: result.runId,
      createdAt: result.endedAt,
      gameMinutes: 30,
      inventories: { Odo: { iron_ingot: 3 } },
    }
    expect(CheckpointSchema.parse(checkpoint).inventories.Odo).toEqual({ iron_ingot: 3 })
  })

  it('checks run start and end events', () => {
    const start = { runId: 'r1', scenario: 's', scenarioKind: 'skill', variant: 'baseline', seed: null }
    expect(checkEventPayload('run.start', start).ok).toBe(true)
    expect(checkEventPayload('run.start', { ...start, scenarioKind: 'hut' }).ok).toBe(false)
    expect(checkEventPayload('run.end', { runId: 'r1', status: 'won', reason: '' }).ok).toBe(false)
  })
})
