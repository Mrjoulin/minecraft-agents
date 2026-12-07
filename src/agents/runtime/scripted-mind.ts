// A mind that replays scripted decisions, for tests and runtime checks without an LLM. When the script
// runs out it is done. `thinkMs` stands in for LLM latency on the injected clock.
import type { Clock } from '../../runtime/index.js'
import type { AgentView, Decision, Mind } from './types.js'

interface ScriptedMindOptions {
  readonly clock?: Clock
  readonly thinkMs?: number
  /** Sees every view the runtime passes, e.g. to assert on alerts and outcomes. */
  readonly onView?: (view: AgentView) => void
}

export function createScriptedMind(script: readonly Decision[], options: ScriptedMindOptions = {}): Mind {
  let next = 0
  return Object.freeze({
    async decide(view: AgentView): Promise<Decision> {
      options.onView?.(view)
      if (options.clock && options.thinkMs) await options.clock.sleep(options.thinkMs)
      const decision = script[next]
      next += 1
      return decision ?? { kind: 'done', why: 'script finished' }
    },
  })
}
