// Mission Control: one page with every running and finished scenario run.
// Usage: npm run mission-control [-- --runs <dir>]      watch runs/ (or another folder)
//        npm run mission-control -- --demo               fake runs in a temp folder, no Minecraft needed
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createFakeRuns, createMissionControl } from '../../apps/mission-control/index.js'
import { loadConfig, readProcessEnv } from '../config/index.js'
import { errorMessage, systemClock } from '../runtime/index.js'

const DEMO_STEP_MS = 2000

function optionValue(args: readonly string[], name: string): string | null {
  const at = args.indexOf(name)
  return at >= 0 ? (args[at + 1] ?? null) : null
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const config = loadConfig(readProcessEnv())
  const demo = args.includes('--demo')
  const runsDir = demo
    ? fs.mkdtempSync(path.join(os.tmpdir(), 'mission-control-demo-'))
    : path.resolve(optionValue(args, '--runs') ?? config.runsDir)

  const fake = demo ? createFakeRuns({ runsDir, clock: systemClock, random: Math.random }) : null
  const timer = fake
    ? setInterval(() => {
        fake.step()
      }, DEMO_STEP_MS)
    : null
  const control = await createMissionControl({
    runsDir,
    port: config.missionControlPort,
    clock: systemClock,
    onError: (err, context) => {
      console.error(`[mission-control] ${context}: ${errorMessage(err)}`)
    },
  })
  console.log(`Mission Control: ${control.url}  (runs: ${runsDir}${demo ? ', demo data' : ''})`)

  const shutdown = () => {
    if (timer) clearInterval(timer)
    control
      .close()
      .then(() => {
        if (demo) fs.rmSync(runsDir, { recursive: true, force: true })
        process.exit(0)
      })
      .catch((err: unknown) => {
        console.error(`[mission-control] shutdown failed: ${errorMessage(err)}`)
        process.exit(1)
      })
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

main().catch((err: unknown) => {
  console.error(`[mission-control] ${errorMessage(err)}`)
  process.exit(1)
})
