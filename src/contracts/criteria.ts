// Done-criteria: the small predicate language agents use in plans so the Game Master can measure
// progress from the game state instead of trusting reports (docs/dragon/03-planning-and-status.md §3.6).
import { z } from 'zod'

const MAX_COMBINED = 8

const name = z.string().min(1).max(64)
const count = z.number().int().min(1).max(10_000)

/** Whose inventory counts: one agent, every worker (each must hold it), or the team plus shared chests. */
export const HolderSchema = z.union([z.object({ agent: name }), z.literal('each_worker'), z.literal('team')])

export const DIMENSIONS = ['overworld', 'the_nether', 'the_end'] as const
export type Dimension = (typeof DIMENSIONS)[number]

const HasSchema = z.object({ op: z.literal('has'), who: HolderSchema, item: name, count })
const AtSchema = z.object({
  op: z.literal('at'),
  who: name,
  place: name,
  radius: z.number().positive().max(256),
})
const PlacedSchema = z.object({
  op: z.literal('placed'),
  block: name,
  near: name,
  radius: z.number().positive().max(256),
  count: count.default(1),
})
const KilledSchema = z.object({ op: z.literal('killed'), entity: name, count: count.default(1) })
const InDimensionSchema = z.object({
  op: z.literal('in_dimension'),
  who: HolderSchema,
  dimension: z.enum(DIMENSIONS),
})
const ManualSchema = z.object({ op: z.literal('manual'), text: z.string().min(1).max(200) })

export type Criterion =
  | z.infer<typeof HasSchema>
  | z.infer<typeof AtSchema>
  | z.infer<typeof PlacedSchema>
  | z.infer<typeof KilledSchema>
  | z.infer<typeof InDimensionSchema>
  | z.infer<typeof ManualSchema>
  | { readonly op: 'all' | 'any'; readonly of: readonly Criterion[] }

export const CriterionSchema: z.ZodType<Criterion> = z.lazy(() =>
  z.discriminatedUnion('op', [
    HasSchema,
    AtSchema,
    PlacedSchema,
    KilledSchema,
    InDimensionSchema,
    ManualSchema,
    z.object({ op: z.enum(['all', 'any']), of: z.array(CriterionSchema).min(1).max(MAX_COMBINED) }),
  ]),
)

/** True when the criterion can be checked from the game state (no `manual` part anywhere). */
export function isMeasurable(c: Criterion): boolean {
  if (c.op === 'manual') return false
  if (c.op === 'all' || c.op === 'any') return c.of.every(isMeasurable)
  return true
}

/** Every item, block and entity name a criterion refers to (for checking names against game data). */
export function namesIn(c: Criterion): readonly string[] {
  switch (c.op) {
    case 'has':
      return [c.item]
    case 'placed':
      return [c.block]
    case 'killed':
      return [c.entity]
    case 'all':
    case 'any':
      return c.of.flatMap(namesIn)
    default:
      return []
  }
}
