// Runs one scenario: `npm run sim -- run <scenario id or path> [options]`. Wiring only; the logic is in sim/runner.
import path from 'node:path'
import { loadConfig, readProcessEnv } from '../config/index.js'
import {
  defaultRunPaths,
  parseRunArgs,
  resolveCheckedServer,
  runScenario,
  USAGE,
} from '../../sim/runner/index.js'
import { listScenarios } from '../../sim/suite/index.js'
import { runBatchCommand } from './sim-batch.js'
import { runReportCommand } from './sim-report.js'
import { teamRunServices } from './team-services.js'

if (process.argv[2] === 'batch') process.exit(await runBatchCommand(process.argv.slice(3)))
if (process.argv[2] === 'report') process.exit(await runReportCommand(process.argv.slice(3)))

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
const paths = defaultRunPaths(config.root, config.runsDir)
const checked = await resolveCheckedServer(
  paths,
  args.flavour ?? config.server.flavour,
  config.server.jarIsExplicit ? config.server.jar : null,
)
if (!checked.ok) {
  console.error(checked.message)
  process.exit(2)
}
const { server } = checked

const abort = new AbortController()
const cancel = () => {
  abort.abort()
}
process.once('SIGINT', cancel)
process.once('SIGTERM', cancel)

const report = await runScenario(
  {
    scenario: args.scenario,
    variant: args.variant,
    seed: args.seed,
    world: args.world,
    ports: args.ports,
    paths,
    mcVersion: config.mc.version,
    server,
    ...(args.llm ? { llm: args.llm } : {}),
    ...(args.cassette ? { cassette: path.resolve(args.cassette) } : {}),
    ...(args.demo ? { demo: args.demo } : {}),
    keepServer: args.keepServer,
    checkpointAtEnd: args.checkpointAtEnd,
    signal: abort.signal,
    log: (line) => {
      console.error(`[sim] ${line}`)
    },
  },
  teamRunServices(config),
)

if (!report.ok) {
  console.error(report.message)
  process.exit(2)
}
const { result } = report
function startNote(ms: number | null, flavour: string): string {
  return ms === null ? 'server did not start' : `${flavour} server ready in ${(ms / 1000).toFixed(1)}s`
}
const seconds = Math.round(result.wallMs / 1000)
console.log(
  `${result.status.toUpperCase()} ${result.scenario} ${result.runId} in ${seconds}s (${result.reason}; ${startNote(report.serverStartMs, server.flavour)}) -> ${report.resultPath}`,
)
process.exit(result.status === 'passed' ? 0 : 1)
