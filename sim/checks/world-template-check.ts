// Rebuilds a world template from its seed and compares the recorded places with its manifest.
// Usage: npx tsx sim/checks/world-template-check.ts [seed-42]
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { errorMessage } from '../../src/runtime/index.js'
import {
  DEFAULT_PREGEN_RADIUS_CHUNKS,
  buildTemplate,
  loadWorldManifest,
  type Place,
} from '../worlds/index.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const WORLDS_DIR = path.join(ROOT, 'sim', 'worlds')
const CHECK_GAME_PORT = 25579
const CHECK_RCON_PORT = 25580

function comparePlaces(
  expected: Readonly<Record<string, Place>>,
  actual: Readonly<Record<string, Place>>,
): string[] {
  const problems: string[] = []
  for (const [name, place] of Object.entries(expected)) {
    const rebuilt = actual[name]
    if (!rebuilt) {
      problems.push(`missing place "${name}"`)
      continue
    }
    if (rebuilt.x !== place.x || rebuilt.z !== place.z) {
      problems.push(`${name}: expected [${place.x}, ${place.z}], rebuilt [${rebuilt.x}, ${rebuilt.z}]`)
    }
    if (rebuilt.dimension !== place.dimension) {
      problems.push(`${name}: expected ${place.dimension}, rebuilt ${rebuilt.dimension}`)
    }
  }
  return problems
}

async function main(): Promise<void> {
  const id = process.argv[2] ?? 'seed-42'
  const loaded = await loadWorldManifest(WORLDS_DIR, id)
  if (!loaded.ok) throw new Error(loaded.message)
  if (loaded.manifest.seed === undefined) throw new Error(`sim/worlds/${id}.json has no seed`)
  const radius = loaded.manifest.pregen[0]?.radiusChunks ?? DEFAULT_PREGEN_RADIUS_CHUNKS
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), `mas-world-check-${id}-`))
  const started = Date.now()
  try {
    const result = await buildTemplate({
      root: ROOT,
      worldsDir: path.join(temp, 'worlds'),
      id,
      seed: loaded.manifest.seed,
      outputDir: path.join(temp, 'world'),
      folder: `worlds/${id}`,
      jarPath: path.join(ROOT, 'server', 'server.jar'),
      gamePort: CHECK_GAME_PORT,
      rconPort: CHECK_RCON_PORT,
      radiusChunks: radius,
      onProgress: (line) => {
        console.log(line)
      },
    })
    const problems = comparePlaces(loaded.manifest.places, result.manifest.places)
    const seconds = ((Date.now() - started) / 1000).toFixed(1)
    const placeCount = Object.keys(loaded.manifest.places).length
    for (const problem of problems) console.error(`mismatch: ${problem}`)
    console.log(
      `RESULT world-template-check id=${id} ok=${problems.length === 0} places=${placeCount} seconds=${seconds}`,
    )
    if (problems.length > 0) process.exitCode = 1
  } finally {
    await fs.rm(temp, { recursive: true, force: true })
  }
}

main().catch((err: unknown) => {
  console.error(`world-template-check: ${errorMessage(err)}`)
  process.exit(1)
})
