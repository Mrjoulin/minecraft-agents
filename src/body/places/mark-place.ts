// mark_place: the agent names the spot it stands on, so it can `return_to` it later.
import { z } from 'zod'
import { failed, succeeded, type SkillResult, type SkillSpec } from '../../contracts/index.js'
import type { BodyContext } from '../context.js'
import { spotOf } from './dimension.js'
import { nameProblem } from './place-table.js'

const MARK_SECONDS = 1

const MarkPlaceArgs = z.object({ name: z.string().min(1).max(64) })

type MarkPlaceArgs = z.infer<typeof MarkPlaceArgs>

export interface MarkPlaceOut {
  readonly name: string
  readonly x: number
  readonly y: number
  readonly z: number
}

function mark(ctx: BodyContext, name: string): SkillResult<MarkPlaceOut> {
  if (!ctx.places) return failed('INTERNAL', 'this body keeps no place table', 0)
  const marked = ctx.places.mark(name, spotOf(ctx.bot))
  if (!marked.ok) return failed('REFUSED', marked.reason, 0)
  const { x, y, z } = marked.place
  return succeeded({ name, x, y, z }, 0)
}

export const markPlaceSkill: SkillSpec<BodyContext, MarkPlaceArgs, MarkPlaceOut> = {
  name: 'mark_place',
  description:
    'Give the spot you stand on a name you can return_to later (lowercase letters, digits, - or _)',
  args: MarkPlaceArgs,
  preconditions: () => [],
  check: (_, { name }) => nameProblem(name),
  estimate: () => ({ seconds: MARK_SECONDS }),
  run: (ctx, { name }) => Promise.resolve(mark(ctx, name)),
}
