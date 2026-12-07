// Finds and filters the scenarios under `sim/scenarios/` for `npm run sim -- list` and for the suite tests.
import fs from 'node:fs/promises'
import path from 'node:path'
import { loadScenario, type LoadedScenario } from '../runner/index.js'

const MODULE_EXTENSION = '.ts'
const TEST_SUFFIX = '.test.ts'
const ID_WIDTH = 34
const KIND_WIDTH = 9

async function walk(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map(async (e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])),
  )
  return nested.flat()
}

export interface CatalogueEntry {
  readonly file: string
  readonly loaded: LoadedScenario
}

export type Catalogue =
  | { readonly ok: true; readonly entries: readonly CatalogueEntry[] }
  | { readonly ok: false; readonly message: string }

/** Loads every scenario module below `scenariosDir`; the first one that fails to load is reported. */
export async function loadCatalogue(scenariosDir: string): Promise<Catalogue> {
  const files = (await walk(scenariosDir))
    .filter((f) => f.endsWith(MODULE_EXTENSION) && !f.endsWith(TEST_SUFFIX))
    .sort()
  const entries: CatalogueEntry[] = []
  for (const file of files) {
    const loaded = await loadScenario(file, scenariosDir)
    if (!loaded.ok) return { ok: false, message: loaded.message }
    entries.push({ file, loaded: loaded.loaded })
  }
  return { ok: true, entries }
}

export interface ScenarioFilter {
  /** Suite name without the `suite:` prefix. */
  readonly suite?: string
  /** Exact tag. */
  readonly tag?: string
}

export function matchesFilter(tags: readonly string[], filter: ScenarioFilter): boolean {
  if (filter.suite !== undefined && !tags.includes(`suite:${filter.suite}`)) return false
  return filter.tag === undefined || tags.includes(filter.tag)
}

/** One line per scenario: id, kind, tags. */
export function formatEntries(entries: readonly CatalogueEntry[], filter: ScenarioFilter = {}): string[] {
  return entries
    .map((e) => e.loaded.scenario)
    .filter((s) => matchesFilter(s.tags, filter))
    .map((s) => `${s.id.padEnd(ID_WIDTH)} ${s.kind.padEnd(KIND_WIDTH)} ${s.tags.join(' ')}`.trimEnd())
}
