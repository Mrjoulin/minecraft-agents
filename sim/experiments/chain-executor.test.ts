import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Clock } from '../../src/runtime/index.js'
import type { ChainConfig, StagePlayer, StagePlayResult } from '../chains/index.js'
import { findVariant } from '../variants.js'
import {
  ablationMatrix,
  BASELINE,
  createChainExecutor,
  createExperimentRunner,
  type Condition,
  type RunCosts,
} from './index.js'
import { createRunCostReader } from './run-costs.js'

const clock: Clock = { now: () => 0, sleep: () => Promise.resolve() }
const noEvents = () => ({ t: 0, kind: 'status' as const })

const chain: ChainConfig = {
  id: 'fake-full-run',
  autonomy: 'L3',
  stages: [
    { id: 'm0', title: 'A', timeoutGameMin: 1 },
    { id: 'm1', title: 'B', timeoutGameMin: 1 },
  ],
}

function player(play: (stageId: string) => Partial<StagePlayResult>): StagePlayer {
  return {
    play: (stage) =>
      Promise.resolve({
        reached: true,
        assisted: false,
        deaths: 0,
        gameMs: 60_000,
        note: '',
        runId: `run-${stage.id}`,
        checkpoint: `cp-${stage.id}`,
        ...play(stage.id),
      }),
  }
}

const costs: RunCosts = { revisions: 2, llmCalls: 10, llmTokens: 500 }

describe('chain executor', () => {
  it('turns a fully reached chain into a successful run with its time, deaths and costs', async () => {
    const asked: string[][] = []
    const executor = createChainExecutor({
      chain,
      playerFor: () => player((id) => (id === 'm1' ? { deaths: 2 } : {})),
      costsOf: (ids) => {
        asked.push([...ids])
        return Promise.resolve(costs)
      },
      record: noEvents,
      clock,
    })
    const outcome = await executor.play(BASELINE, 1)
    expect(outcome).toEqual({ ok: true, assisted: false, gameMs: 120_000, deaths: 2, ...costs })
    expect(asked).toEqual([['run-m0', 'run-m1']])
  })

  it('counts a failed stage as a failed run with no time', async () => {
    const executor = createChainExecutor({
      chain,
      playerFor: () => player((id) => (id === 'm1' ? { reached: false } : {})),
      costsOf: () => Promise.resolve(costs),
      record: noEvents,
      clock,
    })
    expect(await executor.play(BASELINE, 1)).toMatchObject({ ok: false, gameMs: 0, assisted: false })
  })

  it('never counts an assisted run as success (an L3 chain refuses the assist)', async () => {
    const executor = createChainExecutor({
      chain,
      playerFor: () => player(() => ({ assisted: true })),
      costsOf: () => Promise.resolve(costs),
      record: noEvents,
      clock,
    })
    expect(await executor.play(BASELINE, 1)).toMatchObject({ ok: false, assisted: true })
  })

  it('labels each run with its condition and run number through the player factory', async () => {
    const labels: string[] = []
    const executor = createChainExecutor({
      chain,
      playerFor: (condition, run) => {
        labels.push(`${condition.id}#${run}`)
        return player(() => ({}))
      },
      costsOf: () => Promise.resolve(costs),
      record: noEvents,
      clock,
    })
    const results = await createExperimentRunner({
      conditions: [BASELINE],
      runsPerCondition: 2,
      executor,
      record: noEvents,
      clock,
    }).run()
    expect(labels).toEqual([`${BASELINE.id}#1`, `${BASELINE.id}#2`])
    expect(results[0]?.runs.every((r) => r.ok)).toBe(true)
  })
})

describe('conditions and variants', () => {
  it('every condition is a registered variant with matching overrides', () => {
    for (const condition of ablationMatrix()) {
      const variant = findVariant(condition.id)
      expect(variant, condition.id).not.toBeNull()
      for (const [axis, value] of Object.entries(variant?.overrides ?? {}))
        expect(condition[axis as keyof Condition]).toBe(value)
    }
  })
})

describe('run cost reader', () => {
  it('sums revisions and LLM cost over run folders and skips missing ones', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'costs-'))
    try {
      const run = path.join(dir, 'r1')
      await fs.mkdir(run)
      const lines = [
        { t: 1, kind: 'llm', agent: 'Commander', ms: 100, tokens: 40 },
        { t: 2, kind: 'llm', agent: 'Bram', ms: 200, tokens: 60 },
      ]
      await fs.writeFile(
        path.join(run, 'events.jsonl'),
        lines.map((l) => JSON.stringify(l)).join('\n') + '\n',
      )
      const read = createRunCostReader(dir)
      expect(await read(['r1', 'missing'])).toMatchObject({ llmCalls: 2, llmTokens: 100 })
      expect(await read([])).toEqual({ revisions: 0, llmCalls: 0, llmTokens: 0 })
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})
