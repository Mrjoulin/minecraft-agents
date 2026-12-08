// `npm run sim -- batch ...`: runs scenarios x variants x seeds in parallel. Wiring and printing only;
// the logic is in sim/runner/orchestrator.
import { loadConfig, readProcessEnv } from '../config/index.js'
import {
  BATCH_USAGE,
  createBatchDeps,
  createPrepareEnv,
  defaultRunPaths,
  formatJobLine,
  formatSummary,
  parseBatchArgs,
  prepareBatch,
  resolveCheckedServer,
  runBatch,
} from '../../sim/runner/index.js'

const EXIT_USAGE = 2
const EXIT_FAILED = 1
const EXIT_INTERRUPTED = 130

/** Ctrl-C once stops the batch gracefully, twice kills the servers; returns the function that removes the handlers. */
function handleInterrupts(abort: AbortController, tracker: { readonly killAll: () => unknown }): () => void {
  let interrupts = 0
  const onInterrupt = (): void => {
    interrupts += 1
    if (interrupts === 1) {
      console.error('stopping the batch; press Ctrl-C again to kill the servers at once')
      abort.abort()
      return
    }
    tracker.killAll()
    process.exit(EXIT_INTERRUPTED)
  }
  process.on('SIGINT', onInterrupt)
  process.on('SIGTERM', onInterrupt)
  return () => {
    process.off('SIGINT', onInterrupt)
    process.off('SIGTERM', onInterrupt)
  }
}

/** Runs the batch described by `argv` (everything after `batch`) and returns the process exit code. */
export async function runBatchCommand(argv: readonly string[]): Promise<number> {
  const parsed = parseBatchArgs(argv)
  if (!parsed.ok) {
    console.error(`${parsed.message}\n\n${BATCH_USAGE}`)
    return EXIT_USAGE
  }
  const config = loadConfig(readProcessEnv())
  const paths = defaultRunPaths(config.root, config.runsDir)
  const prepared = await prepareBatch(parsed.request, await createPrepareEnv(paths, config.server.flavour))
  if (!prepared.ok) {
    console.error(prepared.message)
    return EXIT_USAGE
  }
  const { plan } = prepared
  prepared.notes.forEach((note) => {
    console.error(`note: ${note}`)
  })
  const checked = await resolveCheckedServer(
    paths,
    plan.args.flavour,
    config.server.jarIsExplicit ? config.server.jar : null,
  )
  if (!checked.ok) {
    console.error(checked.message)
    return EXIT_USAGE
  }
  const { server } = checked
  const deps = await createBatchDeps({
    paths,
    mcVersion: config.mc.version,
    server,
    portRange: plan.args.portRange,
    onJobChange: (job, finished, total) => {
      console.error(formatJobLine(job, finished, total))
    },
  })
  console.error(`batch: ${plan.jobs.length} jobs, ${plan.args.parallel} at a time, ${server.flavour} server`)
  const abort = new AbortController()
  const removeHandlers = handleInterrupts(abort, deps.tracker)
  const outcome = await runBatch(plan, deps, abort.signal)
  removeHandlers()
  console.log(`\n${formatSummary(outcome.batch)}\n\nbatch folder: ${outcome.dir}`)
  outcome.warnings.forEach((w) => {
    console.error(`warning: ${w}`)
  })
  return outcome.allPassed ? 0 : EXIT_FAILED
}
