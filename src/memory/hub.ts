// The memory of a whole team on one machine: one separate database per agent in one folder, plus
// the checkpoint adapter. Stores are never shared; the hub only opens, lists and copies the files.
import fs from 'node:fs'
import path from 'node:path'
import { errorMessage, type Clock } from '../runtime/index.js'
import { parseInput } from './rows.js'
import { createMemoryStore, type MemoryStore } from './store.js'
import { DB_EXTENSION, databaseFileName } from './transfer.js'
import { AgentNameSchema } from './types.js'
import type { DecayConfig } from './scoring.js'

export interface MemoryHubOptions {
  /** Folder holding `<agent>.sqlite` for every agent, for example `runs/<id>/memory`. */
  readonly dir: string
  readonly clock: Clock
  readonly decay?: DecayConfig
  readonly retention?: number
}

/** Same shape as `AgentStateStore` in `sim/runner/types.ts`, so the runner takes it as it is. */
export interface MemoryAgentState {
  readonly capture: (dir: string) => Promise<void>
  readonly restore: (dir: string) => Promise<void>
}

export interface MemoryHub {
  /** The store of `agent`, opened on first use; the same object on every later call. */
  readonly open: (agent: string) => MemoryStore
  /** Agents with a store open now or a database file in the folder. */
  readonly agents: () => string[]
  /** For the scenario runner: copies every agent's database out to a checkpoint and back. */
  readonly agentState: MemoryAgentState
  readonly close: () => void
}

function listDatabases(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(DB_EXTENSION))
    .map((f) => path.basename(f, DB_EXTENSION))
}

export function createMemoryHub({ dir, clock, decay, retention }: MemoryHubOptions): MemoryHub {
  let stores = new Map<string, MemoryStore>()

  function open(agent: string): MemoryStore {
    const existing = stores.get(agent)
    if (existing) return existing
    const name = parseInput(AgentNameSchema, agent, 'agent name')
    const store = createMemoryStore({
      file: path.join(dir, databaseFileName(name)),
      clock,
      agent: name,
      decay,
      retention,
    })
    stores = new Map(stores).set(name, store)
    return store
  }

  function agents(): string[] {
    return [...new Set([...stores.keys(), ...listDatabases(dir)])].sort()
  }

  function failOn(result: { readonly ok: boolean; readonly message?: string }): void {
    if (!result.ok) throw new Error(result.message)
  }

  const agentState: MemoryAgentState = {
    capture: (target) => {
      try {
        for (const agent of agents()) failOn(open(agent).exportTo(target))
        return Promise.resolve()
      } catch (err) {
        return Promise.reject(new Error(errorMessage(err)))
      }
    },
    restore: (source) => {
      try {
        for (const agent of listDatabases(source)) failOn(open(agent).importFrom(source))
        return Promise.resolve()
      } catch (err) {
        return Promise.reject(new Error(errorMessage(err)))
      }
    },
  }

  return {
    open,
    agents,
    agentState,
    close: () => {
      for (const store of stores.values()) store.close()
      stores = new Map()
    },
  }
}
