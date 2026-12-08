// The real adapters a run is wired from, and the defaults for the parts other lanes will provide.
import { randomBytes } from 'node:crypto'
import { systemClock } from '../../src/runtime/index.js'
import { connectBotAgents } from './agents.js'
import { cloneFolder } from './clone-folder.js'
import { createGameMeasurer } from './measurer.js'
import { connectedSkillInvokerFactory } from './skill-invoker.js'
import { startServerProcess } from './server-process.js'
import type { AgentStateStore, Measurer, RunServices, TeamLauncher } from './types.js'

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** `n` random lowercase letters and digits. */
function randomId(n: number): string {
  return Array.from(randomBytes(n), (b) => ALPHABET[b % ALPHABET.length]).join('')
}

export const TEAM_RUNS_UNAVAILABLE = 'team runs need the agent runtime (A1/A3/A4)'

/** Team scenarios need minds that do not exist yet (tasks A3, A4); the runner reports that as an error. */
export const unavailableTeamLauncher: TeamLauncher = Object.freeze({
  launch: () => Promise.resolve({ ok: false as const, reason: TEAM_RUNS_UNAVAILABLE }),
})

/** Reports no milestones; for tests and runs that must not read the game state. */
export const silentMeasurer: Measurer = Object.freeze({ poll: () => Promise.resolve([]) })

/** Saves nothing; lane 4's memory store replaces it. */
export const noAgentState: AgentStateStore = Object.freeze({
  capture: () => Promise.resolve(),
  restore: () => Promise.resolve(),
})

export function createDefaultServices(): RunServices {
  return Object.freeze({
    clock: systemClock,
    randomId,
    startServer: startServerProcess,
    connectAgents: connectBotAgents,
    cloneFolder: (from: string, to: string) => cloneFolder(from, to),
    teamLauncher: unavailableTeamLauncher,
    measurer: createGameMeasurer(),
    agentState: noAgentState,
    createSkillInvoker: connectedSkillInvokerFactory,
  })
}
