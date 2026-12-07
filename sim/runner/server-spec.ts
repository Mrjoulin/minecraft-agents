// Which server a run starts: the flavour (vanilla or Paper) and the jar that runs it.
import fs from 'node:fs/promises'
import path from 'node:path'
import { DEFAULT_SERVER_FLAVOUR, serverJarName, type ServerFlavour } from '../../src/config/index.js'
import type { RunPaths, ServerSpec } from './types.js'

/** The spec a run uses when its options name none: the vanilla jar in the template server folder. */
export function defaultServerSpec(paths: Pick<RunPaths, 'serverDir'>): ServerSpec {
  return { flavour: DEFAULT_SERVER_FLAVOUR, jarPath: path.join(paths.serverDir, 'server.jar') }
}

/** The server a run uses: `options.server`, or the default. */
export function serverSpecOf(options: {
  readonly server?: ServerSpec
  readonly paths: RunPaths
}): ServerSpec {
  return options.server ?? defaultServerSpec(options.paths)
}

/**
 * `flavour` (from `--flavour` or `MC_SERVER_FLAVOUR`) plus the jar from `MC_SERVER_JAR`, or `null` for the
 * flavour's standard file in the template server folder.
 */
export function resolveServerSpec(
  paths: Pick<RunPaths, 'serverDir'>,
  flavour: ServerFlavour,
  explicitJar: string | null,
): ServerSpec {
  return { flavour, jarPath: explicitJar ?? path.join(paths.serverDir, serverJarName(flavour)) }
}

/** Scenario tags of the End fight; see `flavourProblem`. */
const END_FIGHT_TAGS: readonly string[] = Object.freeze(['phase:m8'])

/**
 * Why a scenario must not run on this flavour, or null. Paper 1.21.4 (build 232) lets bed explosions hurt
 * players as vanilla does but not the dragon (docs/spikes/S0-report.md, "Bed damage on Paper"), so End
 * fight scenarios run on vanilla only.
 */
export function flavourProblem(flavour: ServerFlavour, tags: readonly string[]): string | null {
  if (flavour !== 'paper' || !tags.some((t) => END_FIGHT_TAGS.includes(t))) return null
  return 'End fight scenarios (phase:m8) run on vanilla only: on Paper, bed explosions do not hurt the dragon'
}

/** The error text for a jar that is not there: names the file and says how to get it. */
export function missingJarMessage(spec: ServerSpec): string {
  const how =
    spec.flavour === 'paper'
      ? 'Run ./scripts/get-paper.sh (downloads the latest Paper 1.21.4 build into server/paper.jar), ' +
        'or place a Paper jar there by hand, or point MC_SERVER_JAR at one.'
      : 'Download the official 1.21.4 server.jar from minecraft.net into server/ (see "Setup" in AGENTS.md), ' +
        'or point MC_SERVER_JAR at one.'
  return `The ${spec.flavour} server jar ${spec.jarPath} does not exist. ${how}`
}

/** Null when the jar is a readable file, otherwise `missingJarMessage`. */
export async function checkServerJar(spec: ServerSpec): Promise<string | null> {
  try {
    const stat = await fs.stat(spec.jarPath)
    if (stat.isFile()) return null
  } catch {
    // Any failure to stat (missing, unreadable) means the jar cannot be started; the message below says so.
  }
  return missingJarMessage(spec)
}

export type CheckedServer =
  { readonly ok: true; readonly server: ServerSpec } | { readonly ok: false; readonly message: string }

/** `resolveServerSpec` plus `checkServerJar`: the server to use, or why it cannot start. For CLI pre-flight. */
export async function resolveCheckedServer(
  paths: Pick<RunPaths, 'serverDir'>,
  flavour: ServerFlavour,
  explicitJar: string | null,
): Promise<CheckedServer> {
  const server = resolveServerSpec(paths, flavour, explicitJar)
  const missing = await checkServerJar(server)
  return missing ? { ok: false, message: missing } : { ok: true, server }
}
