// Free game and RCON ports for the jobs of one batch. A port is handed out only if nothing holds it
// (checked with a listen probe) and no running job of this batch has it; it comes back on release.
import net from 'node:net'
import type { RunPorts } from '../types.js'

export const DEFAULT_PORT_RANGE = Object.freeze({ from: 26_000, to: 26_999 })
const MAX_PORT = 65_535

export interface PortRange {
  readonly from: number
  readonly to: number
}

export interface PortAllocator {
  /** Two free ports, or null when the range is used up. Calls are served one at a time. */
  readonly acquire: () => Promise<RunPorts | null>
  /** Frees a pair; `quarantine` keeps it out of this batch afterwards (a start-up failure blamed on it). */
  readonly release: (ports: RunPorts, options?: { readonly quarantine?: boolean }) => void
}

export type PortProbe = (port: number) => Promise<boolean>

/** True when a listener can be opened on `port`; any listen error (in use, no permission) means "not usable". */
export const probePort: PortProbe = (port) =>
  new Promise<boolean>((resolve) => {
    const probe = net.createServer()
    probe.once('error', () => {
      resolve(false)
    })
    probe.listen(port, () => {
      probe.close(() => {
        resolve(true)
      })
    })
  })

/** Checks that a range is two or more valid ports in order. */
export function validatePortRange(range: PortRange): string | null {
  const { from, to } = range
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > MAX_PORT) {
    return 'the port range must be whole ports from 1 to 65535'
  }
  return to > from ? null : 'the port range needs at least two ports'
}

interface AllocatorState {
  readonly held: Set<number>
  readonly quarantined: Set<number>
  cursor: number
}

async function takeFree(range: PortRange, state: AllocatorState, probe: PortProbe): Promise<number | null> {
  const size = range.to - range.from + 1
  for (let i = 0; i < size; i += 1) {
    const port = range.from + ((state.cursor + i) % size)
    if (state.held.has(port) || state.quarantined.has(port)) continue
    if (!(await probe(port))) continue
    state.held.add(port)
    state.cursor = (port - range.from + 1) % size
    return port
  }
  return null
}

export function createPortAllocator(range: PortRange, probe: PortProbe = probePort): PortAllocator {
  const problem = validatePortRange(range)
  if (problem) throw new Error(problem)
  const state: AllocatorState = { held: new Set(), quarantined: new Set(), cursor: 0 }
  let turn: Promise<unknown> = Promise.resolve()

  const pair = async (): Promise<RunPorts | null> => {
    const game = await takeFree(range, state, probe)
    if (game === null) return null
    const rcon = await takeFree(range, state, probe)
    if (rcon === null) {
      state.held.delete(game)
      return null
    }
    return { game, rcon }
  }
  return {
    acquire: () => {
      const result = turn.then(pair)
      turn = result
      return result
    },
    release: (ports, options = {}) => {
      for (const port of [ports.game, ports.rcon]) {
        state.held.delete(port)
        if (options.quarantine) state.quarantined.add(port)
      }
    },
  }
}
