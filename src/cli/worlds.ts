// Builds a world template from its seed. Usage: npx tsx src/cli/worlds.ts build seed-42 [--force]
// The heavy lifting lives in sim/worlds/; this file only wires arguments to the builder and prints.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { errorMessage } from '../runtime/index.js'
import {
  WORLDS_USAGE,
  buildTemplate,
  loadWorldManifest,
  parseWorldsArgs,
  type BuildArguments,
  type BuildTemplateResult,
} from '../../sim/worlds/index.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const WORLDS_DIR = path.join(ROOT, 'sim', 'worlds')
const TEMPLATE_ROOT = path.join(ROOT, 'worlds')

function printResult(result: BuildTemplateResult): void {
  console.log(`manifest ${result.manifestFile}`)
  console.log(`world ${result.worldDir}`)
  for (const [name, place] of Object.entries(result.manifest.places)) {
    console.log(`  ${name}: [${place.x}, ${place.z}] ${place.dimension}`)
  }
}

async function runBuild(args: BuildArguments): Promise<void> {
  const existing = await loadWorldManifest(WORLDS_DIR, args.id)
  const seed = args.seed ?? (existing.ok ? existing.manifest.seed : undefined)
  if (seed === undefined) {
    throw new Error(`No seed in sim/worlds/${args.id}.json; pass --seed <number>`)
  }
  const result = await buildTemplate({
    root: ROOT,
    worldsDir: WORLDS_DIR,
    id: args.id,
    seed,
    outputDir: path.join(TEMPLATE_ROOT, args.id),
    folder: `worlds/${args.id}`,
    jarPath: path.resolve(ROOT, args.jar),
    gamePort: args.gamePort,
    rconPort: args.rconPort,
    radiusChunks: args.radiusChunks,
    force: args.force,
    keepBuild: args.keepBuild,
    onProgress: (line) => {
      console.log(line)
    },
  })
  printResult(result)
}

async function main(): Promise<void> {
  const args = parseWorldsArgs(process.argv.slice(2))
  if (args.command === 'help') {
    console.log(WORLDS_USAGE)
    return
  }
  await runBuild(args)
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(`worlds: ${errorMessage(err)}`)
    process.exit(1)
  },
)
