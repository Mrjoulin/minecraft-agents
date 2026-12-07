// Fakes for the runner's tests: a console that answers like a tiny server, a clock that does not wait,
// and a scenario builder. Nothing here starts a process or opens a socket.
import type { ServerConsole } from '../../../src/gm/index.js'
import { defineScenario, type ScenarioInput } from '../../../src/contracts/index.js'
import type { Clock } from '../../../src/runtime/index.js'
import type { LoadedScenario, SkillAct } from '../types.js'

/** A clock whose `sleep` moves time forward instead of waiting. */
export function createFakeClock(
  start = 1_800_000_000_000,
): Clock & { readonly advance: (ms: number) => void } {
  let now = start
  return {
    now: () => now,
    sleep: (ms: number) => {
      now += ms
      return Promise.resolve()
    },
    advance: (ms: number) => {
      now += ms
    },
  }
}

export interface FakeConsole extends ServerConsole {
  readonly sent: string[]
}

/** Answers every command with `reply(command)`; remembers what was sent. */
export function createFakeConsole(
  reply: (command: string) => string | Promise<string> = () => '',
): FakeConsole {
  const sent: string[] = []
  return {
    sent,
    run: (command) => {
      sent.push(command)
    },
    query: (command) => {
      sent.push(command)
      return Promise.resolve(reply(command))
    },
    ready: () => Promise.resolve(),
    close: () => Promise.resolve(),
  }
}

export const SKILL_SCENARIO: ScenarioInput = {
  id: 'fake-skill',
  kind: 'skill',
  world: 'fake',
  start: { synthetic: { agents: [{ name: 'Tester', at: 'spot', kit: 'oak-logs' }] } },
  team: { commander: null, workers: 0, personas: 'none' },
  success: ({ team }) => team.count('oak_planks') >= 8,
  fail: ({ team }) => team.deaths > 0,
  timeout: { gameMinutes: 2 },
}

/** A validated scenario (defaults applied) with `overrides` on top. */
export function scenarioWith(
  overrides: Partial<ScenarioInput> = {},
  act: SkillAct | null = null,
): LoadedScenario {
  return { scenario: defineScenario({ ...SKILL_SCENARIO, ...overrides }), act, file: 'fake.ts' }
}
