// Runs one scenario: `npm run sim -- run <scenario id or path> [options]`. Wiring only; the logic is in sim/runner.
import { loadConfig, readProcessEnv } from '../config/index.js'
import { defaultRunPaths, parseRunArgs, runScenario, USAGE } from '../../sim/runner/index.js'
import { listScenarios } from '../../sim/suite/index.js'
import { runBatchCommand } from './sim-batch.js'

if (process.argv[2] === 'batch') process.exit(await runBatchCommand(process.argv.slice(3)))

if (process.argv[2] === 'list') {
  const listed = await listScenarios(
    process.argv.slice(3),
    defaultRunPaths(loadConfig(readProcessEnv()).root).scenariosDir,
  )
  if (!listed.ok) {
    console.error(listed.message)
    process.exit(2)
  }
  console.log(listed.lines.join('\n'))
  process.exit(0)
}

const parsed = parseRunArgs(process.argv.slice(2))
if (!parsed.ok) {
  console.error(`${parsed.message}\n\n${USAGE}`)
  process.exit(2)
}
const { args } = parsed
const config = loadConfig(readProcessEnv())

const abort = new AbortController()
const cancel = () => {
  abort.abort()
}
process.once('SIGINT', cancel)
process.once('SIGTERM', cancel)

const report = await runScenario({
  scenario: args.scenario,
  variant: args.variant,
  seed: args.seed,
  ports: args.ports,
  paths: defaultRunPaths(config.root, config.runsDir),
  mcVersion: config.mc.version,
  keepServer: args.keepServer,
  checkpointAtEnd: args.checkpointAtEnd,
  signal: abort.signal,
  log: (line) => {
    console.error(`[sim] ${line}`)
  },
})

if (!report.ok) {
  console.error(report.message)
  process.exit(2)
}
const { result } = report
const seconds = Math.round(result.wallMs / 1000)
console.log(
  `${result.status.toUpperCase()} ${result.scenario} ${result.runId} in ${seconds}s (${result.reason}) -> ${report.resultPath}`,
)
process.exit(result.status === 'passed' ? 0 : 1)
