// Every scenario call to a provisional skill uses the shared argument names (see `provisional-shapes.ts`).
// The calls are read from the scenario sources, so a scenario cannot drift from the table unnoticed.
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PROVISIONAL_SKILL_KEYS, checkProvisionalKeys } from './provisional-shapes.js'

const SCENARIOS_DIR = path.resolve(import.meta.dirname, '..', 'scenarios')
const CALL = /invokeSkill\(\s*[^,()]+,\s*'([a-z_]+)'\s*(,\s*\{)?/g

interface SkillCall {
  readonly skill: string
  readonly keys: readonly string[]
}

/** The text between the braces that open at `start` (just after the `{`), or '' when they never close. */
function objectBody(source: string, start: number): string {
  let depth = 1
  for (let i = start; i < source.length; i++) {
    if ('{[('.includes(source.charAt(i))) depth++
    if ('}])'.includes(source.charAt(i))) depth--
    if (depth === 0) return source.slice(start, i)
  }
  return ''
}

/** The top-level keys of an object literal body: `a: 1, b, c: { d: 2 }` gives a, b, c. */
function topLevelKeys(body: string): readonly string[] {
  const parts: string[] = []
  let depth = 0
  let from = 0
  for (let i = 0; i < body.length; i++) {
    if ('{[('.includes(body.charAt(i))) depth++
    if ('}])'.includes(body.charAt(i))) depth--
    if (body.charAt(i) === ',' && depth === 0) {
      parts.push(body.slice(from, i))
      from = i + 1
    }
  }
  parts.push(body.slice(from))
  return parts.map((p) => p.trim()).flatMap((p) => (p === '' ? [] : [p.split(':')[0]?.trim() ?? p]))
}

function callsIn(source: string): readonly SkillCall[] {
  return [...source.matchAll(CALL)].map((m) => {
    const opensObject = m[2] !== undefined
    const keys = opensObject ? topLevelKeys(objectBody(source, m.index + m[0].length)) : []
    return { skill: m[1] ?? '', keys }
  })
}

async function scenarioFiles(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map(async (e) =>
      e.isDirectory()
        ? scenarioFiles(path.join(dir, e.name))
        : e.name.endsWith('.ts')
          ? [path.join(dir, e.name)]
          : [],
    ),
  )
  return nested.flat()
}

describe('provisional skill calls in the scenarios', () => {
  it('use only the shared argument names', async () => {
    const problems: string[] = []
    for (const file of await scenarioFiles(SCENARIOS_DIR)) {
      const calls = callsIn(await readFile(file, 'utf8'))
      for (const call of calls) {
        for (const why of checkProvisionalKeys(call.skill, call.keys)) {
          problems.push(`${path.relative(SCENARIOS_DIR, file)}: ${why}`)
        }
      }
    }
    expect(problems).toEqual([])
  })

  it('never name a quantity n', () => {
    for (const [skill, shape] of Object.entries(PROVISIONAL_SKILL_KEYS)) {
      expect([...shape.required, ...shape.optional], skill).not.toContain('n')
    }
  })

  it('catch drift in the checker itself', () => {
    expect(checkProvisionalKeys('shear', ['animal', 'wool'])).toHaveLength(3)
    expect(checkProvisionalKeys('use_portal', ['to'])).toEqual(['use_portal: unknown argument "to"'])
    expect(checkProvisionalKeys('kill_blaze', ['blazeId'])).toEqual([])
    expect(checkProvisionalKeys('kill_blaze', ['count'])).toEqual([
      'kill_blaze: unknown argument "count"',
      'kill_blaze: missing "blazeId"',
    ])
    expect(checkProvisionalKeys('craft', ['item', 'count'])).toEqual([])
  })

  it('reads the calls of a scenario source', () => {
    const source =
      "await invokeSkill(A, 'branch_mine', { ore: 'iron', y: LEVEL, count: { n: 1 } })\nawait invokeSkill(A, 'eat')"
    expect(callsIn(source)).toEqual([
      { skill: 'branch_mine', keys: ['ore', 'y', 'count'] },
      { skill: 'eat', keys: [] },
    ])
  })
})
