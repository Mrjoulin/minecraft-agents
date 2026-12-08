import { describe, expect, it } from 'vitest'
import { loadedScenario } from './__fixtures__/fakes.js'
import { prepareBatch, type PrepareEnv } from './prepare-batch.js'
import { parseBatchArgs, type BatchRequest } from './batch-args.js'
import { checkVariants, planJobs, seedList } from './plan-jobs.js'
import { requiredTags, selectScenarios, type ScenarioSource } from './select-scenarios.js'
import { findVariant, variantNames } from '../../variants.js'

const SCENARIOS = [
  loadedScenario('craft-planks', ['suite:smoke', 'skill:craft_planks']),
  loadedScenario('kill-blaze', ['suite:nether', 'phase:m5', 'skill:kill_blaze']),
  loadedScenario('fortress', ['suite:smoke', 'phase:m5']),
]

function sourceOf(scenarios = SCENARIOS): ScenarioSource {
  return {
    load: (ref) => {
      const found = scenarios.find((s) => s.scenario.id === ref || s.file === ref)
      return Promise.resolve(
        found
          ? { ok: true as const, loaded: found }
          : { ok: false as const, message: `No scenario "${ref}"` },
      )
    },
    listFiles: () => Promise.resolve(scenarios.map((s) => s.file)),
  }
}

const ids = (list: readonly { scenario: { id: string } }[]) => list.map((s) => s.scenario.id)

describe('selectScenarios', () => {
  it('takes named scenarios as they are', async () => {
    const result = await selectScenarios({ refs: ['kill-blaze'], suite: null, tags: [] }, sourceOf())
    expect(result.ok && ids(result.scenarios)).toEqual(['kill-blaze'])
  })
  it('picks a suite by its tag', async () => {
    const result = await selectScenarios({ refs: [], suite: 'smoke', tags: [] }, sourceOf())
    expect(result.ok && ids(result.scenarios)).toEqual(['craft-planks', 'fortress'])
  })
  it('picks by a tag, and requires every tag when several are given', async () => {
    const one = await selectScenarios({ refs: [], suite: null, tags: ['phase:m5'] }, sourceOf())
    expect(one.ok && ids(one.scenarios)).toEqual(['kill-blaze', 'fortress'])
    const both = await selectScenarios({ refs: [], suite: 'smoke', tags: ['phase:m5'] }, sourceOf())
    expect(both.ok && ids(both.scenarios)).toEqual(['fortress'])
  })
  it('lists a scenario once when it is named and also tagged', async () => {
    const result = await selectScenarios({ refs: ['fortress'], suite: 'smoke', tags: [] }, sourceOf())
    expect(result.ok && ids(result.scenarios)).toEqual(['fortress', 'craft-planks'])
  })
  it('explains an empty selection and an unknown name', async () => {
    const none = await selectScenarios({ refs: [], suite: 'missing', tags: [] }, sourceOf())
    expect(none).toEqual({ ok: false, message: 'No scenario has all of the tags: suite:missing' })
    const unknown = await selectScenarios({ refs: ['nope'], suite: null, tags: [] }, sourceOf())
    expect(unknown).toEqual({ ok: false, message: 'No scenario "nope"' })
  })
  it('reports scenario files that cannot be loaded instead of skipping them', async () => {
    const broken: ScenarioSource = {
      load: () => Promise.resolve({ ok: false as const, message: 'Invalid scenario in x.ts' }),
      listFiles: () => Promise.resolve(['x.ts']),
    }
    const result = await selectScenarios({ refs: [], suite: 'smoke', tags: [] }, broken)
    expect(result).toEqual({ ok: false, message: 'Invalid scenario in x.ts' })
  })
  it('puts the suite tag first', () => {
    expect(requiredTags({ suite: 'smoke', tags: ['phase:m5', 'suite:smoke'] })).toEqual([
      'suite:smoke',
      'phase:m5',
    ])
  })
})

describe('planJobs and variants', () => {
  it('makes every combination of scenario, variant and seed', () => {
    const jobs = planJobs(SCENARIOS.slice(0, 2), ['baseline', 'async'], seedList(3))
    expect(jobs).toHaveLength(12)
    expect(new Set(jobs.map((j) => j.id)).size).toBe(12)
    expect(jobs[0]).toMatchObject({ id: 'job-001', variant: 'baseline', seed: 1 })
    expect(jobs[11]).toMatchObject({ id: 'job-012', variant: 'async', seed: 3 })
  })
  it('makes one job per cell with no seed when seeds are not asked for', () => {
    expect(seedList(null)).toEqual([null])
    expect(planJobs(SCENARIOS.slice(0, 1), ['baseline'], seedList(null))[0]?.seed).toBeNull()
  })
  it('accepts registered variants and rejects the others', () => {
    expect(checkVariants(['baseline', 'baseline'], findVariant, variantNames())).toEqual({
      ok: true,
      names: ['baseline'],
    })
    expect(checkVariants(['baseline', 'wild'], findVariant, variantNames())).toEqual({
      ok: false,
      message: `Unknown variant wild (known: ${variantNames().join(', ')})`,
    })
  })
})

describe('parseBatchArgs', () => {
  const parse = (...argv: string[]) => parseBatchArgs(argv)
  it('reads scenarios and every option', () => {
    const parsed = parse(
      'a',
      'b.ts',
      '--suite',
      'smoke',
      '--tag',
      'phase:m5',
      '--tag',
      'x',
      '--variant',
      'baseline,async',
    )
    expect(parsed.ok && parsed.request).toMatchObject({
      refs: ['a', 'b.ts'],
      suite: 'smoke',
      tags: ['phase:m5', 'x'],
      variants: ['baseline', 'async'],
      seeds: null,
      parallel: null,
      retries: 1,
      flavour: null,
    })
    expect(parse('a', '--flavour', 'paper').ok && parse('a', '--flavour', 'paper')).toMatchObject({
      request: { flavour: 'paper' },
    })
    const more = parse(
      'a',
      '--seeds',
      '6',
      '--parallel',
      '4',
      '--retries',
      '0',
      '--port-range',
      '27000-27100',
    )
    expect(more.ok && more.request).toMatchObject({
      seeds: 6,
      parallel: 4,
      retries: 0,
      portRange: { from: 27_000, to: 27_100 },
    })
  })
  it.each([
    [[], /name a scenario/],
    [['a', '--seeds', '0'], /--seeds needs a whole number/],
    [['a', '--parallel', 'x'], /--parallel/],
    [['a', '--port-range', '100'], /--port-range/],
    [['a', '--port-range', '300-200'], /at least two ports/],
    [['a', '--variant'], /--variant needs/],
    [['a', '--flavour', 'spigot'], /--flavour needs one of: vanilla, paper/],
    [['a', '--flavour'], /--flavour needs one of/],
    [['a', '--nope'], /unknown option --nope/],
  ])('rejects %j', (argv, message) => {
    const parsed = parseBatchArgs(argv)
    expect(parsed.ok ? null : parsed.message).toMatch(message)
  })
})

describe('prepareBatch', () => {
  const request: BatchRequest = {
    refs: [],
    suite: 'smoke',
    tags: [],
    variants: ['baseline'],
    seeds: 2,
    worlds: null,
    skipUnfit: false,
    parallel: null,
    retries: 1,
    flavour: null,
    portRange: { from: 26_000, to: 26_999 },
  }
  const env = (over: Partial<PrepareEnv> = {}): PrepareEnv => ({
    source: sourceOf(),
    findVariant,
    variantNames,
    worlds: [],
    freeMemoryBytes: 10 * 1024 ** 3,
    cpus: 14,
    defaultFlavour: 'vanilla',
    ...over,
  })
  it('plans the jobs and chooses parallelism from free memory', async () => {
    const prepared = await prepareBatch(request, env())
    expect(prepared.ok && prepared.plan.jobs).toHaveLength(4)
    expect(prepared.ok && prepared.plan.args).toMatchObject({
      scenarios: ['craft-planks', 'fortress'],
      parallel: 4,
      seeds: 2,
    })
  })
  it('records the flavour: the request wins over the configured default', async () => {
    const fromConfig = await prepareBatch(request, env({ defaultFlavour: 'paper' }))
    expect(fromConfig.ok && fromConfig.plan.args.flavour).toBe('paper')
    const fromFlag = await prepareBatch({ ...request, flavour: 'vanilla' }, env({ defaultFlavour: 'paper' }))
    expect(fromFlag.ok && fromFlag.plan.args.flavour).toBe('vanilla')
  })
  it('lets --parallel override the default', async () => {
    const prepared = await prepareBatch({ ...request, parallel: 9 }, env())
    expect(prepared.ok && prepared.plan.args.parallel).toBe(9)
  })
  it('stops on an unknown variant before looking at scenarios', async () => {
    const prepared = await prepareBatch({ ...request, variants: ['nope'] }, env())
    expect(prepared).toMatchObject({ ok: false })
  })
})
