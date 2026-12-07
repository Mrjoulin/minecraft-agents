// `npm run sim -- list [--suite <name>] [--tag <tag>]`: the scenario ids with their kind and tags.
import { formatEntries, loadCatalogue, type ScenarioFilter } from './catalogue.js'

export const LIST_USAGE = 'Usage: npm run sim -- list [--suite <name>] [--tag <tag>]'

export type ListResult =
  { readonly ok: true; readonly lines: readonly string[] } | { readonly ok: false; readonly message: string }

type FilterResult =
  { readonly ok: true; readonly filter: ScenarioFilter } | { readonly ok: false; readonly message: string }

/** `argv` is everything after `list`. */
export function parseListArgs(argv: readonly string[]): FilterResult {
  let filter: ScenarioFilter = {}
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) return { ok: false, message: `${flag} needs a value` }
    if (flag === '--suite') filter = { ...filter, suite: value }
    else if (flag === '--tag') filter = { ...filter, tag: value }
    else return { ok: false, message: `unknown option ${flag ?? ''}` }
  }
  return { ok: true, filter }
}

export async function listScenarios(argv: readonly string[], scenariosDir: string): Promise<ListResult> {
  const parsed = parseListArgs(argv)
  if (!parsed.ok) return { ok: false, message: `${parsed.message}\n${LIST_USAGE}` }
  const catalogue = await loadCatalogue(scenariosDir)
  if (!catalogue.ok) return catalogue
  return { ok: true, lines: formatEntries(catalogue.entries, parsed.filter) }
}
