// Building and writing `runs/<id>/result.json`.
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  RUN_FILES,
  RunResultSchema,
  type MilestoneReached,
  type RunResult,
  type RunStatus,
  type Scenario,
} from '../../src/contracts/index.js'
import type { RunEnd } from './end-state.js'
import type { WorldRef } from './types.js'

export interface ResultInputs {
  readonly runId: string
  readonly scenario: Pick<Scenario, 'id' | 'kind'>
  readonly variant: string
  readonly seed: number | null
  readonly world: WorldRef
  readonly end: RunEnd
  readonly startedAtMs: number
  readonly endedAtMs: number
  readonly gameMinutes: number
  readonly milestones: readonly MilestoneReached[]
  readonly deaths: number
  readonly assists: number
  readonly checkpoint: string | null
}

/** Validates the finished run against the contract; throws on a programmer error. */
export function buildResult(i: ResultInputs): RunResult {
  return RunResultSchema.parse({
    runId: i.runId,
    scenario: i.scenario.id,
    kind: i.scenario.kind,
    variant: i.variant,
    seed: i.seed,
    world: i.world.id,
    worldSeed: i.world.seed,
    status: i.end.status,
    reason: i.end.reason,
    startedAt: new Date(i.startedAtMs).toISOString(),
    endedAt: new Date(i.endedAtMs).toISOString(),
    wallMs: Math.max(0, i.endedAtMs - i.startedAtMs),
    gameMinutes: i.gameMinutes,
    milestones: i.milestones,
    deaths: i.deaths,
    assists: i.assists,
    checkpoint: i.checkpoint,
  })
}

/** Writes the result next to the run's other files and returns its path. */
export async function writeResult(runDir: string, result: RunResult): Promise<string> {
  const file = path.join(runDir, RUN_FILES.result)
  await fs.writeFile(file, JSON.stringify(result, null, 2) + '\n')
  return file
}

/** An error end for a failure the runner itself hit (setup, server, adapter). */
export function errorEnd(reason: string): RunEnd {
  return { status: 'error' satisfies RunStatus, reason }
}
