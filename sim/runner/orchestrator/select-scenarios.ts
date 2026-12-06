// Chooses the scenarios of a batch: the ones named on the command line, plus every scenario under
// `sim/scenarios/` that carries all the requested tags (`--suite smoke` means the tag `suite:smoke`).
import type { LoadedScenario, ScenarioLoad } from '../types.js'

const SUITE_TAG_PREFIX = 'suite:'

export interface SelectionRequest {
  /** Scenario ids or paths. */
  readonly refs: readonly string[]
  readonly suite: string | null
  readonly tags: readonly string[]
}

export interface ScenarioSource {
  /** Loads a scenario by id or path. */
  readonly load: (ref: string) => Promise<ScenarioLoad>
  /** Every scenario module under the scenarios folder. */
  readonly listFiles: () => Promise<readonly string[]>
}

export type Selection =
  | { readonly ok: true; readonly scenarios: readonly LoadedScenario[] }
  | { readonly ok: false; readonly message: string }

/** The tags a scenario must carry: the suite tag first, then the explicit ones, without repeats. */
export function requiredTags(request: Pick<SelectionRequest, 'suite' | 'tags'>): readonly string[] {
  const suite = request.suite === null ? [] : [`${SUITE_TAG_PREFIX}${request.suite}`]
  return [...new Set([...suite, ...request.tags])]
}

async function loadAll(
  refs: readonly string[],
  source: ScenarioSource,
): Promise<{ loaded: LoadedScenario[]; problems: string[] }> {
  const results = await Promise.all(refs.map((ref) => source.load(ref)))
  return {
    loaded: results.flatMap((r) => (r.ok ? [r.loaded] : [])),
    problems: results.flatMap((r) => (r.ok ? [] : [r.message])),
  }
}

async function byTags(tags: readonly string[], source: ScenarioSource): Promise<Selection> {
  const files = await source.listFiles()
  const { loaded, problems } = await loadAll(files, source)
  if (problems.length > 0) return { ok: false, message: problems.join('\n') }
  const matching = loaded.filter((l) => tags.every((t) => l.scenario.tags.includes(t)))
  if (matching.length === 0) {
    return { ok: false, message: `No scenario has all of the tags: ${tags.join(', ')}` }
  }
  return { ok: true, scenarios: matching }
}

/** Explicit scenarios first, then the tagged ones; each scenario file appears once. */
export async function selectScenarios(request: SelectionRequest, source: ScenarioSource): Promise<Selection> {
  const named = await loadAll(request.refs, source)
  if (named.problems.length > 0) return { ok: false, message: named.problems.join('\n') }
  const tags = requiredTags(request)
  let tagged: readonly LoadedScenario[] = []
  if (tags.length > 0) {
    const selection = await byTags(tags, source)
    if (!selection.ok) return selection
    tagged = selection.scenarios
  }
  const unique = new Map([...named.loaded, ...tagged].map((l) => [l.file, l]))
  if (unique.size === 0) return { ok: false, message: 'No scenarios selected' }
  return { ok: true, scenarios: [...unique.values()] }
}
