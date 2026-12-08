import { describe, expect, it } from 'vitest'
import type { BatchFile, JobRecord } from './batch-file.js'
import { formatJobLine, formatSummary } from './format.js'

const JOB: JobRecord = {
  id: 'job-002',
  scenario: 'craft-planks',
  variant: 'baseline',
  seed: 2,
  world: 'pool-1',
  worldSeed: '8363883376303312479',
  status: 'passed',
  reason: 'success predicate',
  runId: 'craft-planks-x',
  gameMinutes: 0.04,
  wallMs: 41_300,
  peakRssMb: 512.4,
  serverStartMs: 4_200,
  attempts: [],
}

describe('formatJobLine', () => {
  it('shows progress, the job and how it ended', () => {
    expect(formatJobLine(JOB, 2, 6)).toBe(
      '[2/6] job-002 craft-planks baseline world=pool-1 seed=2: passed in 41s (success predicate)',
    )
  })
  it('mentions the tries when there was a retry, and queued and running jobs', () => {
    const attempt = {
      runId: null,
      ports: null,
      status: 'error' as const,
      reason: 'x',
      wallMs: 0,
      peakRssMb: null,
      serverStartMs: null,
      infrastructure: true,
    }
    expect(formatJobLine({ ...JOB, attempts: [attempt, attempt] }, 1, 2)).toContain('after 2 tries')
    expect(formatJobLine({ ...JOB, status: 'queued', seed: null }, 0, 2)).toBe(
      '[0/2] job-002 craft-planks baseline world=pool-1: queued',
    )
    expect(formatJobLine({ ...JOB, status: 'running', attempts: [attempt] }, 0, 2)).toContain(
      'running (try 2)',
    )
  })
})

describe('formatSummary', () => {
  it('prints a table with the columns of the report and the pass count', () => {
    const batch: BatchFile = {
      batchId: 'batch-1',
      createdAt: '2026-12-06T10:00:00.000Z',
      endedAt: null,
      status: 'finished',
      args: {
        scenarios: [],
        suite: null,
        tags: [],
        variants: [],
        seeds: null,
        worlds: [],
        parallel: 1,
        retries: 1,
        flavour: 'vanilla',
        portRange: { from: 1, to: 2 },
      },
      machine: { cpus: 1, freeMemoryMb: null },
      peakRssMb: 512.4,
      jobs: [
        JOB,
        {
          ...JOB,
          id: 'job-003',
          status: 'failed',
          seed: null,
          gameMinutes: null,
          wallMs: null,
          peakRssMb: null,
          serverStartMs: null,
        },
      ],
    }
    const text = formatSummary(batch)
    expect(text).toContain('scenario')
    expect(text).toContain('game min')
    expect(text).toMatch(/job-002\s+craft-planks\s+baseline\s+pool-1\s+2\s+passed\s+0\.0\s+41s\s+4\.2s\s+512/)
    expect(text).toMatch(/job-003\s+craft-planks\s+baseline\s+pool-1\s+-\s+failed\s+-\s+-\s+-\s+-/)
    expect(text).toContain('1/2 passed (batch finished)')
  })
})
