// A tiny pretend server for runner tests: it answers the commands the runner sends and keeps item counts,
// deaths and game time, so a whole run can be driven without Minecraft.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Body } from '../../../src/contracts/index.js'
import { createFakeClock, createFakeConsole, type FakeConsole } from './fakes.js'
import type { RunServices, ServerStartOptions } from '../types.js'
import { createDefaultServices } from '../services.js'
import type { ServerHandle } from '../types.js'

const TICKS_PER_POLL = 200

export interface FakeGame {
  readonly console: FakeConsole
  readonly items: Map<string, number>
  readonly state: {
    ticks: number
    deaths: number
    stopped: boolean
    closed: string[]
    started: ServerStartOptions | null
  }
  /** Called with the number of `time query` calls so far; tests use it to react to the run's progress. */
  onTime: (call: number) => void | Promise<void>
}

export function createFakeGame(): FakeGame {
  const items = new Map<string, number>()
  const state = {
    ticks: 1000,
    deaths: 0,
    stopped: false,
    closed: [] as string[],
    started: null as ServerStartOptions | null,
  }
  let timeCalls = 0
  const game: FakeGame = {
    items,
    state,
    onTime: () => undefined,
    console: createFakeConsole((command) => answer(command)),
  }
  function answer(command: string): string | Promise<string> {
    const give = /^give \S+ minecraft:(\S+) (\d+)$/.exec(command)
    if (give?.[1]) items.set(give[1], (items.get(give[1]) ?? 0) + Number(give[2]))
    const clear = /^clear \S+ minecraft:(\S+) 0$/.exec(command)
    if (clear?.[1]) {
      const n = items.get(clear[1]) ?? 0
      return n > 0 ? `Found ${n} matching item(s) on player X` : 'No items were found on player X'
    }
    if (command === 'time query gametime') {
      timeCalls += 1
      state.ticks += TICKS_PER_POLL
      // Waits for the test's reaction (e.g. dropping a request file) so the next poll sees it.
      const reply = `The time is ${state.ticks}`
      return Promise.resolve(game.onTime(timeCalls)).then(() => reply)
    }
    if (command.startsWith('scoreboard players get')) return `X has ${state.deaths} [deaths]`
    if (command.startsWith('data get entity')) {
      const list = [...items].map(([id, count]) => `{count: ${count}, Slot: 0b, id: "minecraft:${id}"}`)
      return `X has the following entity data: [${list.join(', ')}]`
    }
    return command === 'save-all flush' ? 'Saving the game (this may take a moment!)Saved the game' : ''
  }
  return game
}

export interface TestLayout {
  readonly root: string
  readonly paths: {
    readonly root: string
    readonly runsDir: string
    readonly checkpointsDir: string
    readonly worldsDir: string
    readonly scenariosDir: string
    readonly serverDir: string
  }
  readonly cleanup: () => Promise<void>
}

/** A temporary repository layout with a fake template world, manifest and server folder. */
export async function createTestLayout(): Promise<TestLayout> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'runner-'))
  const paths = {
    root,
    runsDir: path.join(root, 'runs'),
    checkpointsDir: path.join(root, 'checkpoints'),
    worldsDir: path.join(root, 'worlds'),
    scenariosDir: path.join(root, 'scenarios'),
    serverDir: path.join(root, 'server'),
  }
  await fs.mkdir(paths.worldsDir, { recursive: true })
  await fs.mkdir(paths.serverDir, { recursive: true })
  await fs.mkdir(path.join(root, 'world-src', 'region'), { recursive: true })
  await fs.writeFile(path.join(root, 'world-src', 'level.dat'), 'level')
  await fs.writeFile(
    path.join(paths.serverDir, 'server.properties'),
    'server-port=25565\nrcon.password=template\n',
  )
  await fs.writeFile(
    path.join(paths.worldsDir, 'fake.json'),
    JSON.stringify({ folder: 'world-src', places: { spot: { x: 10, z: 20 } } }),
  )
  return { root, paths, cleanup: () => fs.rm(root, { recursive: true, force: true }) }
}

/** Services wired to `game`: no process, no bots; copies are real but small. */
export function createFakeServices(game: FakeGame, over: Partial<RunServices> = {}): RunServices {
  const server: ServerHandle = {
    console: game.console,
    waitForLog: () => Promise.resolve('found'),
    stop: () => {
      game.state.stopped = true
      return Promise.resolve({ graceful: true, note: null })
    },
  }
  return {
    ...createDefaultServices(),
    clock: createFakeClock(),
    randomId: (n) => 'abcdefghijklmnopqrstuvwxyz012345'.slice(0, n),
    startServer: (options) => {
      game.state.started = options
      return Promise.resolve({ ok: true, server })
    },
    connectAgents: ({ names }) =>
      Promise.resolve({
        ok: true,
        agents: names.map((name) => ({
          name,
          // The runner only passes bodies through to `act`; scenarios in these tests do not call them.
          body: {} as unknown as Body,
          isSettled: () => true,
          close: () => {
            game.state.closed.push(name)
          },
        })),
      }),
    cloneFolder: async (from, to) => {
      await fs.cp(from, to, { recursive: true })
      return { method: 'copy' as const }
    },
    ...over,
  }
}
