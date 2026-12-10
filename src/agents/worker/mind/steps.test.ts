import { describe, expect, it, vi } from 'vitest'
import type { StatusReport } from '../../../contracts/index.js'
import { retryDelay } from './report.js'
import { flushReport } from './steps.js'
import { DEFAULT_WORKER_MIND_OPTIONS, type MindCore, type MissionPort } from './types.js'

const report: StatusReport = {
  task: 't1',
  status: 'done',
  progress: '1 of 1 steps done',
  blockers: [],
  needs: [],
  eta: null,
  planChanged: null,
}

function coreWith(heard: boolean[], clock = { ms: 0 }) {
  const sendReport = vi.fn<MissionPort['report']>(() =>
    heard.shift()
      ? {
          ok: true,
          message: {
            speaker: 'Ana',
            text: '',
            volume: 'talk',
            to: 'Commander',
            heardBy: ['Commander'],
            at: 0,
          },
        }
      : { ok: false, reason: 'not_heard', error: 'not heard', message: null },
  )
  const port: MissionPort = { take: () => [], answer: vi.fn(), report: sendReport }
  const core = {
    deps: {
      agent: 'Ana',
      missions: port,
      record: vi.fn(),
      clock: { now: () => clock.ms, sleep: () => Promise.resolve() },
    },
    options: DEFAULT_WORKER_MIND_OPTIONS,
    mission: null,
    pendingReport: { report, alarm: false, to: 'Commander', tries: 0, retryAt: 0 },
  } as unknown as MindCore
  return { core, sendReport }
}

describe('reports nobody heard', () => {
  it('are sent again after the mission is over, until the commander hears one', () => {
    const clock = { ms: 0 }
    const { core, sendReport } = coreWith([false, true], clock)
    flushReport(core)
    expect(core.pendingReport).not.toBeNull()
    clock.ms = core.pendingReport?.retryAt ?? 0
    flushReport(core)
    expect(core.pendingReport).toBeNull()
    expect(sendReport).toHaveBeenCalledTimes(2)
    // The retry (#198): an unheard report is shouted again, so it can reach a far commander.
    expect(sendReport).toHaveBeenLastCalledWith('Ana', 'Commander', report, { alarm: false, volume: 'shout' })
  })
})

describe('backing off', () => {
  it('waits longer after each report nobody heard, up to a limit', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((tries) => retryDelay(tries, 10_000, 120_000))).toEqual([
      10_000, 20_000, 40_000, 80_000, 120_000, 120_000, 120_000,
    ])
  })

  it('does not send again before its time', () => {
    const clock = { ms: 0 }
    const { core, sendReport } = coreWith([false, false, true], clock)
    flushReport(core)
    const first = core.pendingReport
    expect(first).toMatchObject({ tries: 1, retryAt: 10_000 })
    clock.ms = 9_999
    flushReport(core)
    expect(sendReport).toHaveBeenCalledTimes(1)
    clock.ms = 10_000
    flushReport(core)
    expect(core.pendingReport).toMatchObject({ tries: 2, retryAt: 30_000 })
  })
})
