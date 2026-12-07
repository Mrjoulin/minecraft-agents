// Finds a scenario module by id or path, validates its default export and picks up the `act` of skill scenarios.
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { ScenarioSchema } from '../../src/contracts/index.js'
import { errorMessage } from '../../src/runtime/index.js'
import type { ScenarioLoad, SkillAct } from './types.js'

const SCENARIO_EXTENSIONS = ['.ts', '.js', '.mjs']

/** A reference with a path separator or a module extension is a path; anything else is a scenario id. */
export function isScenarioPath(ref: string): boolean {
  return ref.includes('/') || ref.includes(path.sep) || SCENARIO_EXTENSIONS.some((ext) => ref.endsWith(ext))
}

async function walk(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map(async (e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])),
  )
  return nested.flat()
}

/** Every scenario module (`.ts`, `.js`, `.mjs`, not tests) below `scenariosDir`, sorted so the result is stable. */
export async function listScenarioFiles(scenariosDir: string): Promise<string[]> {
  let files: string[]
  try {
    files = await walk(scenariosDir)
  } catch (err) {
    throw new Error(`Cannot read scenarios folder ${scenariosDir}: ${errorMessage(err)}`, { cause: err })
  }
  return files.filter((f) => SCENARIO_EXTENSIONS.includes(path.extname(f)) && !f.includes('.test.')).sort()
}

/** Every `<dir>/**\/<id>.<ext>` below `scenariosDir`, sorted so the result is stable. */
export async function findScenarioFiles(scenariosDir: string, id: string): Promise<string[]> {
  const files = await listScenarioFiles(scenariosDir)
  const names = SCENARIO_EXTENSIONS.map((ext) => `${id}${ext}`)
  return files.filter((f) => names.includes(path.basename(f))).sort()
}

async function resolveFile(ref: string, scenariosDir: string): Promise<string | { error: string }> {
  if (isScenarioPath(ref)) return path.resolve(ref)
  const matches = await findScenarioFiles(scenariosDir, ref)
  if (matches.length === 0) return { error: `No scenario "${ref}" under ${scenariosDir}` }
  if (matches.length > 1) return { error: `Scenario id "${ref}" is ambiguous: ${matches.join(', ')}` }
  return matches[0] ?? { error: `No scenario "${ref}"` }
}

/** Loads `ref` (id or path). Expected problems (missing, invalid, no `act`) come back as values. */
export async function loadScenario(ref: string, scenariosDir: string): Promise<ScenarioLoad> {
  let file: string | { error: string }
  try {
    file = await resolveFile(ref, scenariosDir)
  } catch (err) {
    return { ok: false, message: errorMessage(err) }
  }
  if (typeof file !== 'string') return { ok: false, message: file.error }
  let module: Record<string, unknown>
  try {
    module = (await import(pathToFileURL(file).href)) as Record<string, unknown>
  } catch (err) {
    return { ok: false, message: `Cannot load scenario ${file}: ${errorMessage(err)}` }
  }
  return fromModule(module, file)
}

/** Validates an imported module; exported for tests. */
export function fromModule(module: Record<string, unknown>, file: string): ScenarioLoad {
  // Re-validated although defineScenario already did: a module may export a plain object.
  const parsed = ScenarioSchema.safeParse(module.default)
  if (!parsed.success) {
    return { ok: false, message: `Invalid scenario in ${file}: ${z.prettifyError(parsed.error)}` }
  }
  const act = module.act
  if (act !== undefined && typeof act !== 'function') {
    return { ok: false, message: `Scenario ${file}: "act" must be a function` }
  }
  if (parsed.data.kind === 'skill' && act === undefined) {
    return { ok: false, message: `Skill scenario ${file} must export a function "act(ctx)"` }
  }
  return { ok: true, loaded: { scenario: parsed.data, act: (act as SkillAct | undefined) ?? null, file } }
}
