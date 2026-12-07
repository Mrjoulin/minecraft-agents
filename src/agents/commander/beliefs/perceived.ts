// What the commander itself perceived about a worker (task A6): only its own sight (within its sight
// radius), what it heard, what workers answered it, and its own chest audits. Never another agent's
// internals, memory or persona.

/** Where a skill took place, as the commander could see it. */
export interface Setting {
  /** Night, or a dark place. */
  readonly dark: boolean
  readonly underground: boolean
  readonly dimension: 'overworld' | 'the_nether' | 'the_end'
}

export type Perceived =
  | {
      /** The commander saw a worker start, finish, fail or refuse a skill (a refusal is visible: the worker stops). */
      readonly type: 'skill'
      readonly agent: string
      readonly at: number
      readonly skill: string
      readonly outcome: 'started' | 'ok' | 'failed' | 'refused'
      readonly setting: Setting
      /** The animal, mob or item involved, when visible. */
      readonly target: string | null
    }
  | { readonly type: 'heard'; readonly agent: string; readonly at: number; readonly text: string }
  /** A sentence the commander's own eyes produced, e.g. "Bram is standing by the campfire". */
  | {
      readonly type: 'saw'
      readonly agent: string
      readonly at: number
      readonly text: string
      readonly dark: boolean
    }
  | {
      readonly type: 'answer'
      readonly agent: string
      readonly at: number
      readonly answer: 'accept' | 'negotiate' | 'refuse'
      readonly reason: string | null
    }
  | {
      /** A chest audit: what the worker said it put in, and what the commander found. */
      readonly type: 'audit'
      readonly agent: string
      readonly at: number
      readonly item: string
      readonly claimed: number
      readonly found: number
    }
  | {
      readonly type: 'holding'
      readonly agent: string
      readonly at: number
      readonly item: string
      readonly count: number
    }
  | { readonly type: 'idle'; readonly agent: string; readonly at: number; readonly ms: number }
