import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { listScenarios, parseListArgs } from './list-command.js'

const SCENARIOS = path.resolve(import.meta.dirname, '..', 'scenarios')

describe('parseListArgs', () => {
  it('parses a suite and a tag', () => {
    expect(parseListArgs(['--suite', 'smoke', '--tag', 'phase:m1'])).toEqual({
      ok: true,
      filter: { suite: 'smoke', tag: 'phase:m1' },
    })
    expect(parseListArgs([])).toEqual({ ok: true, filter: {} })
  })
  it('rejects unknown options and options without a value', () => {
    expect(parseListArgs(['--suite']).ok).toBe(false)
    expect(parseListArgs(['--suite', '--tag']).ok).toBe(false)
    expect(parseListArgs(['--nope', 'x']).ok).toBe(false)
  })
})

describe('listScenarios', () => {
  it('lists the real scenarios and filters them by suite and by tag', async () => {
    const all = await listScenarios([], SCENARIOS)
    const smoke = await listScenarios(['--suite', 'smoke'], SCENARIOS)
    const rods = await listScenarios(['--tag', 'skill:kill_blaze'], SCENARIOS)
    expect(all.ok && all.lines.length).toBeGreaterThanOrEqual(25)
    expect(smoke.ok && smoke.lines.every((l) => l.includes('suite:smoke'))).toBe(true)
    expect(rods.ok && rods.lines).toEqual([expect.stringContaining('fortress-blaze-rods-7')])
  })
  it('explains a bad option together with the usage', async () => {
    const bad = await listScenarios(['--nope', 'x'], SCENARIOS)
    expect(!bad.ok && bad.message).toContain('Usage')
  })
})
