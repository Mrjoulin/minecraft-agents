// Turns a parsed command line into a plan: which scenarios, which variants, how many jobs at once.
// Every problem a user can cause (unknown scenario or variant, empty selection) is reported here, before
// any server starts.
import type { ServerFlavour } from '../../../src/config/index.js'
import type { Variant } from '../../variants.js'
import type { BatchRequest } from './batch-args.js'
import type { BatchPlan } from './run-batch.js'
import { checkVariants, planJobs, seedList } from './plan-jobs.js'
import { selectScenarios, type ScenarioSource } from './select-scenarios.js'
import { defaultParallel } from './system.js'

export interface PrepareEnv {
  readonly source: ScenarioSource
  readonly findVariant: (name: string) => Variant | null
  readonly variantNames: () => readonly string[]
  readonly freeMemoryBytes: number
  readonly cpus: number
  /** Flavour used when the request names none (`MC_SERVER_FLAVOUR`). */
  readonly defaultFlavour: ServerFlavour
}

export type Prepared =
  { readonly ok: true; readonly plan: BatchPlan } | { readonly ok: false; readonly message: string }

/** Selects scenarios, validates variants and builds the job list and the batch record's `args`. */
export async function prepareBatch(request: BatchRequest, env: PrepareEnv): Promise<Prepared> {
  const variants = checkVariants(request.variants, env.findVariant, env.variantNames())
  if (!variants.ok) return variants
  const selection = await selectScenarios(request, env.source)
  if (!selection.ok) return selection
  const jobs = planJobs(selection.scenarios, variants.names, seedList(request.seeds))
  const parallel = request.parallel ?? defaultParallel(env.freeMemoryBytes, env.cpus)
  return {
    ok: true,
    plan: {
      jobs,
      args: {
        scenarios: selection.scenarios.map((s) => s.scenario.id),
        suite: request.suite,
        tags: [...request.tags],
        variants: [...variants.names],
        seeds: request.seeds,
        parallel,
        retries: request.retries,
        flavour: request.flavour ?? env.defaultFlavour,
        portRange: request.portRange,
      },
    },
  }
}
