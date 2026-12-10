// Builds the stage player an entry point asked for (`--player`): the Game Master assist player, or the
// scenario player wired to the real runner, the team launcher and the orchestrator's port allocator and
// server tracker. Shared by `npm run chain` and `npm run experiments`.
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import {
  createPortAllocator,
  createServerTracker,
  createSystemProbe,
  defaultRunPaths,
  loadScenario,
  resolveCheckedServer,
  runScenario,
  type PortAllocator,
  type RunPorts,
  type ServerTracker,
} from '../runner/index.js'
import { createTeamRunServices } from '../team/index.js'
import { createAssistPlayer } from './assist-player.js'
import type { ChainFlags } from './chain-flags.js'
import { DEFAULT_PLAYER_PORT_RANGE, type PlayerArgs } from './player-args.js'
import type { StagePlayer } from './runner.js'
import { createScenarioPlayer, type ScenarioPlayerDeps } from './scenario-player.js'

/** Hands out one fixed pair of ports, one holder at a time (the `--port` / `--rcon-port` flags). */
export function createFixedPorts(ports: RunPorts): PortAllocator {
  let held = false
  return {
    acquire: () => {
      if (held) return Promise.resolve(null)
      held = true
      return Promise.resolve(ports)
    },
    release: () => {
      held = false
    },
  }
}

export interface PlayerSetup {
  /** The player for one run; `variant` and `seed` label every run it starts (ablation conditions). */
  readonly playerFor: (label: { variant?: string; seed?: number | null }) => StagePlayer
  /** Kills any server process this setup started and left alive (second Ctrl-C). */
  readonly killServers: () => void
  /** One line saying what plays the stages, for the report header. */
  readonly describe: string
}

export type PlayerSetupResult =
  { readonly ok: true; readonly setup: PlayerSetup } | { readonly ok: false; readonly message: string }

function assistSetup(): PlayerSetup {
  return {
    playerFor: () => createAssistPlayer(),
    killServers: () => undefined,
    describe: 'Game Master assist player (no run; never a success)',
  }
}

/** The scenario player's deps that only a demo run sets (`--world`, `--demo`, `--continue-on-fail`, ...). */
function demoDeps(flags: ChainFlags | undefined): Partial<ScenarioPlayerDeps> {
  if (!flags) return {}
  return {
    world: flags.world,
    ...(flags.demo ? { demo: flags.demo } : {}),
    fromCheckpoint: flags.fromCheckpoint,
    continueOnFail: flags.continueOnFail,
    // Every stage leaves a checkpoint to restart from, the last one too.
    checkpointLast: flags.continueOnFail || flags.demo !== null,
  }
}

async function scenarioDeps(
  args: PlayerArgs,
  tracker: ServerTracker,
  log: (line: string) => void,
): Promise<Omit<ScenarioPlayerDeps, 'variant' | 'seed'> | string> {
  const config = loadConfig(readProcessEnv())
  const paths = defaultRunPaths(config.root, config.runsDir)
  const checked = await resolveCheckedServer(
    paths,
    args.flavour ?? config.server.flavour,
    config.server.jarIsExplicit ? config.server.jar : null,
  )
  if (!checked.ok) return checked.message
  return {
    runScenario,
    loadScenario: (id) => loadScenario(id, paths.scenariosDir),
    services: createTeamRunServices(config),
    paths,
    mcVersion: config.mc.version,
    server: checked.server,
    ports: args.ports ? createFixedPorts(args.ports) : createPortAllocator(DEFAULT_PLAYER_PORT_RANGE),
    tracker,
    llm: args.llm,
    log,
  }
}

export async function createPlayerSetup(
  args: PlayerArgs,
  log: (line: string) => void,
  flags?: ChainFlags,
): Promise<PlayerSetupResult> {
  if (args.player === 'assist') return { ok: true, setup: assistSetup() }
  const tracker = createServerTracker({ probe: createSystemProbe() })
  const deps = await scenarioDeps(args, tracker, log)
  if (typeof deps === 'string') return { ok: false, message: deps }
  return {
    ok: true,
    setup: {
      playerFor: (label) => createScenarioPlayer({ ...deps, ...demoDeps(flags), ...label }),
      killServers: () => {
        tracker.killAll()
      },
      describe: `scenario player, ${args.llm} LLM mode${args.variant ? `, variant ${args.variant}` : ''}, runs from checkpoints${flags?.demo ? ', DEMO (assisted)' : ''}`,
    },
  }
}
