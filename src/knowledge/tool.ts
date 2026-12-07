// Uniform shape of the lookup tools agents call through the LLM (task K2): a name, a one-line
// description for the prompt, a zod schema that validates raw arguments, and a JSON-serialisable
// result. The agent runtime lists these and feeds an LLM-supplied arguments object through args
// before run().
import type { z } from 'zod'

export interface LookupTool<A> {
  readonly name: string
  readonly description: string
  readonly args: z.ZodType<A>
  run(args: A): unknown
}
