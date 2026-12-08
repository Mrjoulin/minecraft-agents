// Turns a parsed command line into a plan: which scenarios, which variants, which worlds, how many jobs at
// once. Every problem a user can cause (unknown scenario, variant or world, a world that cannot host a
// scenario, empty selection) is reported here, before any server starts.
import type { ServerFlavour } from '../../../src/config/index.js'
import { selectWorlds, type WorldEntry } from '../../worlds/index.js'
import type { Variant } from '../../variants.js'
import type { LoadedScenario } from '../types.js'
import type { BatchRequest } from './batch-args.js'
import type { BatchPlan } from './run-batch.js'
import { checkVariants, planJobs, seedList, OWN_WORLDS, type WorldChoices } from './plan-jobs.js'
import { selectScenarios, type ScenarioSource } from './select-scenarios.js'
import { defaultParallel } from './system.js'
import { formatRefusals, planWorldFits } from './world-fit.js'

export interface PrepareEnv {
  readonly source: ScenarioSource
  readonly findVariant: (name: string) => Variant | null
  readonly variantNames: () => readonly string[]
  /** Every world template manifest and whether its folder is here. */
  readonly worlds: readonly WorldEntry[]
  readonly freeMemoryBytes: number
  readonly cpus: number
  /** Flavour used when the request names none (`MC_SERVER_FLAVOUR`). */
  readonly defaultFlavour: ServerFlavour
}

export type Prepared =
  | { readonly ok: true; readonly plan: BatchPlan; readonly notes: readonly string[] }
  | { readonly ok: false; readonly message: string }

type Chosen =
  | {
      readonly ok: true
      readonly ids: readonly string[]
      readonly choices: WorldChoices
      readonly notes: readonly string[]
    }
  | { readonly ok: false; readonly message: string }

function seedLookup(worlds: readonly WorldEntry[]): (id: string) => string | null {
  return (id) => worlds.find((w) => w.id === id)?.manifest.seed ?? null
}

/** Resolves `--worlds` against the catalogue and the scenarios; without it every scenario keeps its world. */
function chooseWorlds(request: BatchRequest, scenarios: readonly LoadedScenario[], env: PrepareEnv): Chosen {
  const seedOf = seedLookup(env.worlds)
  if (request.worlds === null) return { ok: true, ids: [], choices: { ...OWN_WORLDS, seedOf }, notes: [] }
  const selection = selectWorlds(request.worlds, env.worlds)
  if (!selection.ok) return selection
  const entries = env.worlds.filter((w) => selection.ids.includes(w.id))
  const absent = entries.filter((w) => !w.present).map((w) => w.id)
  if (absent.length > 0) {
    return {
      ok: false,
      message: `World folder missing for ${absent.join(', ')}; build it with: npx tsx src/cli/worlds.ts build-missing`,
    }
  }
  const fits = planWorldFits(scenarios, entries)
  if (fits.refusals.length > 0 && !request.skipUnfit)
    return { ok: false, message: formatRefusals(fits.refusals) }
  const notes = fits.refusals.map((r) => `skipped ${r.scenario} in ${r.world}: ${r.reason}`)
  const choices: WorldChoices = {
    seedOf,
    forScenario: (s) => fits.allowed.get(s.scenario.id) ?? [],
  }
  return { ok: true, ids: selection.ids, choices, notes }
}

/** Selects scenarios, validates variants and worlds and builds the job list and the batch record's `args`. */
export async function prepareBatch(request: BatchRequest, env: PrepareEnv): Promise<Prepared> {
  const variants = checkVariants(request.variants, env.findVariant, env.variantNames())
  if (!variants.ok) return variants
  const selection = await selectScenarios(request, env.source)
  if (!selection.ok) return selection
  const worlds = chooseWorlds(request, selection.scenarios, env)
  if (!worlds.ok) return worlds
  const jobs = planJobs(selection.scenarios, variants.names, seedList(request.seeds), worlds.choices)
  if (jobs.length === 0) return { ok: false, message: 'No scenario fits any of the chosen worlds' }
  const parallel = request.parallel ?? defaultParallel(env.freeMemoryBytes, env.cpus)
  return {
    ok: true,
    notes: worlds.notes,
    plan: {
      jobs,
      args: {
        scenarios: selection.scenarios.map((s) => s.scenario.id),
        suite: request.suite,
        tags: [...request.tags],
        variants: [...variants.names],
        seeds: request.seeds,
        worlds: [...worlds.ids],
        parallel,
        retries: request.retries,
        flavour: request.flavour ?? env.defaultFlavour,
        portRange: request.portRange,
      },
    },
  }
}
