// World templates: `build <id>`, `build-missing` and `screen <seed...>`. Usage: see WORLDS_USAGE (no arguments).
// The heavy lifting lives in sim/worlds/; this file only wires arguments to it and prints.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { errorMessage } from '../runtime/index.js'
import {
  WORLDS_USAGE,
  buildMissingWorlds,
  buildTemplate,
  loadWorldManifest,
  POOL_TAGS,
  parseWorldsArgs,
  runScreening,
  type BuildArguments,
  type BuildMissingArguments,
  type BuildTemplateResult,
  type ScreenArguments,
} from '../../sim/worlds/index.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const WORLDS_DIR = path.join(ROOT, 'sim', 'worlds')
const TEMPLATE_ROOT = path.join(ROOT, 'worlds')

function say(line: string): void {
  console.log(line)
}

function printResult(result: BuildTemplateResult): void {
  say(`manifest ${result.manifestFile}`)
  say(`world ${result.worldDir}`)
  for (const [name, place] of Object.entries(result.manifest.places)) {
    say(`  ${name}: [${place.x}, ${place.z}] ${place.dimension}`)
  }
}

async function runBuild(args: BuildArguments): Promise<void> {
  const existing = await loadWorldManifest(WORLDS_DIR, args.id)
  const seed = args.seed ?? (existing.ok ? existing.manifest.seed : undefined)
  if (seed === undefined) {
    throw new Error(`No seed in sim/worlds/${args.id}.json; pass --seed <number>`)
  }
  const tags = args.tags.length > 0 ? args.tags : existing.ok ? existing.manifest.tags : []
  const result = await buildTemplate({
    root: ROOT,
    worldsDir: WORLDS_DIR,
    id: args.id,
    seed,
    tags,
    outputDir: path.join(TEMPLATE_ROOT, args.id),
    folder: `worlds/${args.id}`,
    jarPath: path.resolve(ROOT, args.jar),
    gamePort: args.gamePort,
    rconPort: args.rconPort,
    radiusChunks: args.radiusChunks,
    force: args.force,
    keepBuild: args.keepBuild,
    lenient: args.lenient || tags.includes(POOL_TAGS.control),
    onProgress: say,
  })
  printResult(result)
}

async function runBuildMissing(args: BuildMissingArguments): Promise<void> {
  const result = await buildMissingWorlds({
    root: ROOT,
    worldsDir: WORLDS_DIR,
    templateRoot: TEMPLATE_ROOT,
    jarPath: path.resolve(ROOT, args.jar),
    gamePort: args.gamePort,
    rconPort: args.rconPort,
    radiusChunks: args.radiusChunks,
    onProgress: say,
  })
  say(`built ${result.built.length}: ${result.built.join(', ') || 'nothing missing'}`)
  if (result.unbuildable.length > 0) say(`no seed to rebuild from: ${result.unbuildable.join(', ')}`)
}

async function runScreen(args: ScreenArguments): Promise<void> {
  const summary = await runScreening({
    root: ROOT,
    worldsDir: WORLDS_DIR,
    jarPath: path.resolve(ROOT, args.jar),
    seeds: args.seeds,
    fromCandidates: args.fromCandidates,
    rescreen: args.rescreen,
    gamePort: args.gamePort,
    rconPort: args.rconPort,
    parallel: args.parallel,
    onResult: (result) => {
      say(JSON.stringify(result))
    },
  })
  const passed = summary.results.filter((r) => r.verdict.pass).length
  say(`screened ${summary.results.length} seeds, ${passed} passed; results in ${summary.resultsFile}`)
}

async function main(): Promise<void> {
  const args = parseWorldsArgs(process.argv.slice(2))
  if (args.command === 'help') say(WORLDS_USAGE)
  else if (args.command === 'build') await runBuild(args)
  else if (args.command === 'build-missing') await runBuildMissing(args)
  else await runScreen(args)
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(`worlds: ${errorMessage(err)}`)
    process.exit(1)
  },
)
