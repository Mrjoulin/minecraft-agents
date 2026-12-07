import { describe, expect, it, vi } from 'vitest'
import type { StatusReport } from '../../../contracts/index.js'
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

function coreWith(heard: boolean[]) {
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
      clock: { now: () => 0, sleep: () => Promise.resolve() },
    },
    options: DEFAULT_WORKER_MIND_OPTIONS,
    mission: null,
    pendingReport: { report, alarm: false, to: 'Commander' },
  } as unknown as MindCore
  return { core, sendReport }
}

describe('reports nobody heard', () => {
  it('are sent again after the mission is over, until the commander hears one', () => {
    const { core, sendReport } = coreWith([false, true])
    flushReport(core)
    expect(core.pendingReport).not.toBeNull()
    flushReport(core)
    expect(core.pendingReport).toBeNull()
    expect(sendReport).toHaveBeenCalledTimes(2)
    expect(sendReport).toHaveBeenLastCalledWith('Ana', 'Commander', report, { alarm: false })
  })
})
