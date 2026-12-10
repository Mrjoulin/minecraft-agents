// Spectator watcher of a demo run: anyone who joins and is not on the team is put into spectator mode and taken
// to the team, so colleagues can watch without taking part. Polls the player list over RCON.
import type { RecordEvent } from '../../src/contracts/index.js'
import type { ServerConsole } from '../../src/gm/index.js'
import { errorMessage, type Clock } from '../../src/runtime/index.js'

const SPECTATOR_POLL_MS = 2_000
const PLAYER_NAME = /^[A-Za-z0-9_]{1,16}$/
const LIST_REPLY = /players online:\s*(.*)$/

/** `--ops anna,bob`: valid player names, or an error message. */
export function parseOperators(value: string | undefined): readonly string[] | string {
  const names = (value ?? '').split(',').map((name) => name.trim())
  if (names.length === 0 || names.some((name) => !PLAYER_NAME.test(name)))
    return '--ops needs player names separated by commas (letters, digits, _; at most 16 characters)'
  return names
}

/**
 * Commands that admit one watcher: an operator first (so it can /tp and /gamemode), then spectator mode and a
 * teleport to the first team member. Operator names match case-insensitively.
 */
export function admitCommands(name: string, team: readonly string[], operators: readonly string[]): string[] {
  const op = operators.some((o) => o.toLowerCase() === name.toLowerCase()) ? [`op ${name}`] : []
  const target = team.find((member) => PLAYER_NAME.test(member))
  return [...op, `gamemode spectator ${name}`, ...(target ? [`tp ${name} ${target}`] : [])]
}

/** Valid player names from a `list` reply ("There are 2 of a max of 20 players online: A, B"). */
export function parseOnlinePlayers(reply: string): string[] {
  const match = LIST_REPLY.exec(reply.trim())
  if (!match) return []
  return (match[1] ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => PLAYER_NAME.test(name))
}

export interface SpectatorPlan {
  /** Guests seen for the first time (since they last left). */
  readonly joined: readonly string[]
  /** Every guest online now; the next poll treats them as handled. */
  readonly known: ReadonlySet<string>
}

/** Decides who is new, so the loop only has to run commands. Team names match case-insensitively. */
export function planSpectators(
  online: readonly string[],
  team: readonly string[],
  known: ReadonlySet<string>,
): SpectatorPlan {
  const teamNames = new Set(team.map((name) => name.toLowerCase()))
  const guests = online.filter((name) => !teamNames.has(name.toLowerCase()))
  return { joined: guests.filter((name) => !known.has(name)), known: new Set(guests) }
}

export interface WatcherDeps {
  readonly console: ServerConsole
  readonly clock: Clock
  readonly record: RecordEvent
  readonly signal: AbortSignal
  /** The run's agents; a new spectator is taken to the first one. */
  readonly team: readonly string[]
  /** Watchers made operators when they join (`DemoSettings.operators`). */
  readonly operators?: readonly string[]
}

async function admit(deps: WatcherDeps, name: string): Promise<void> {
  const operators = deps.operators ?? []
  for (const command of admitCommands(name, deps.team, operators)) await deps.console.query(command)
  const target = deps.team.find((member) => PLAYER_NAME.test(member))
  const operator = operators.some((o) => o.toLowerCase() === name.toLowerCase())
  deps.record('spectator.joined', { name, followed: target ?? null, operator })
}

async function pollOnce(deps: WatcherDeps, known: ReadonlySet<string>): Promise<ReadonlySet<string>> {
  const online = parseOnlinePlayers(await deps.console.query('list'))
  const plan = planSpectators(online, deps.team, known)
  for (const name of plan.joined) await admit(deps, name)
  return plan.known
}

/** Starts the watcher; the returned function stops it. It also stops when `deps.signal` aborts. */
export function startSpectatorWatcher(deps: WatcherDeps): () => Promise<void> {
  const stopped = new AbortController()
  const done = (async () => {
    let known: ReadonlySet<string> = new Set()
    while (!deps.signal.aborted && !stopped.signal.aborted) {
      try {
        known = await pollOnce(deps, known)
      } catch (err) {
        deps.record('error', { where: 'spectators', message: errorMessage(err) })
      }
      await deps.clock.sleep(SPECTATOR_POLL_MS)
    }
  })()
  return async () => {
    stopped.abort()
    await done
  }
}
