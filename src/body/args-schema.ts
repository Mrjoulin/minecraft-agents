// Argument schemas of skills as JSON Schema, for the tool lists agents read.
import { z } from 'zod'

/** JSON Schema of a skill's arguments for tool lists; `{}` when the schema cannot be expressed. */
export function argsSchemaOf(args: z.ZodType): Readonly<Record<string, unknown>> {
  try {
    return z.toJSONSchema(args, { unrepresentable: 'any' })
  } catch {
    // A few skills validate with custom refinements; the agent still sees the name and description.
    return {}
  }
}
