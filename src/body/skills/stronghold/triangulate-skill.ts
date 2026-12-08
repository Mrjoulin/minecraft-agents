// triangulate: work out where the stronghold is from the logged eye throws. No movement, no waiting.
import { z } from 'zod'
import { failed, succeeded, type Missing, type SkillSpec } from '../../../contracts/index.js'
import type { BodyContext } from '../../context.js'
import type { EyeLog } from './eye-log.js'
import { baselineBlocks, MIN_BASELINE_BLOCKS, triangulate, type TriangulationFailure } from './eye-math.js'

const ESTIMATE_SECONDS = 1

export interface TriangulateOut {
  /** The north-west corner of the chunk that holds the stronghold's entrance staircase. */
  readonly x: number
  readonly z: number
  /** How far the throw lines miss that point on average; near 0 for exact headings. */
  readonly spreadBlocks: number
  readonly crossingDegrees: number
  readonly throwsUsed: number
}

const DETAIL: Readonly<Record<TriangulationFailure, string>> = {
  NEED_TWO_THROWS: 'Only one throw is known; throw again from somewhere else',
  TOO_CLOSE: `The throws were made less than ${MIN_BASELINE_BLOCKS} blocks apart`,
  TOO_PARALLEL: 'The flight lines are nearly parallel; throw again from a point off to the side',
  BEHIND: 'The flight lines cross behind a thrower; one of the throws was misread',
}

function needsBaseline(log: EyeLog): readonly Missing[] {
  return baselineBlocks(log.throws()) >= MIN_BASELINE_BLOCKS ? [] : [{ need: 'eye_throws_200_blocks_apart' }]
}

/** The `triangulate` skill over the throws `throw_eye` logged. */
export function createTriangulateSkill(
  log: EyeLog,
): SkillSpec<BodyContext, Record<string, never>, TriangulateOut> {
  return {
    name: 'triangulate',
    description: 'Work out where the stronghold is from eye throws made at least 200 blocks apart',
    args: z.strictObject({}),
    preconditions: () => needsBaseline(log),
    estimate: () => ({ seconds: ESTIMATE_SECONDS }),
    run(_ctx, _args, signal) {
      if (signal.aborted) return Promise.resolve(failed('CANCELLED', 'Cancelled by caller', 0))
      const throws = log.throws()
      const result = triangulate(throws)
      if (!result.ok) return Promise.resolve(failed('INTERNAL', DETAIL[result.reason], 0))
      log.setEstimate({ point: result.point, spreadBlocks: result.spreadBlocks })
      return Promise.resolve(
        succeeded(
          {
            x: Math.round(result.point.x),
            z: Math.round(result.point.z),
            spreadBlocks: result.spreadBlocks,
            crossingDegrees: result.crossing,
            throwsUsed: throws.length,
          },
          0,
        ),
      )
    },
  }
}
