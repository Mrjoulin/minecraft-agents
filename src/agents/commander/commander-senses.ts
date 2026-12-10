// The commander's own senses as prompt text (A7): where it is, what it carries, what is around it. Without them
// it planned every stage as a fresh world ("gather wood" while standing in the End with full gear). Facts
// only, from its own body (rule 4); the wiring code reads them, the prompt states them.
import { describeSenses } from '../prompts/index.js'
import type { WorkerSnapshot } from '../worker/index.js'

export interface CommanderSenses {
  readonly snapshot: WorkerSnapshot
  readonly inventory: Readonly<Record<string, number>>
}

/** The senses as prompt lines; undefined without senses, so the prompt leaves the section out. */
export function sensesText(read: (() => CommanderSenses) | undefined): string | undefined {
  if (!read) return undefined
  const { snapshot, inventory } = read()
  return `${describeSenses(snapshot)}\nYou carry: ${JSON.stringify(inventory)}`
}
