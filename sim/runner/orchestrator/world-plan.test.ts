import { describe, expect, it } from 'vitest'
import { WorldManifestSchema, type WorldEntry } from '../../worlds/index.js'
import { findVariant, variantNames } from '../../variants.js'
import { scenarioWith } from '../__fixtures__/fakes.js'
import type { LoadedScenario } from '../types.js'
import { parseBatchArgs, type BatchRequest } from './batch-args.js'
import { planJobs, seedList } from './plan-jobs.js'
import { prepareBatch, type PrepareEnv } from './prepare-batch.js'
import type { ScenarioSource } from './select-scenarios.js'
import { FIXED_WORLD_TAG, formatRefusals, planWorldFits, startPlaceNames, whyNotFit } from './world-fit.js'

const SEED = '8363883376303312479'

interface WorldSpec {
  readonly places: string[]
  readonly tags?: string[]
  readonly present?: boolean
  readonly seed?: string
}

function world(id: string, spec: WorldSpec): WorldEntry {
  const manifest = WorldManifestSchema.parse({
    folder: `worlds/${id}`,
    seed: spec.seed,
    tags: spec.tags ?? [],
    places: Object.fromEntries(spec.places.map((p) => [p, { x: 0, z: 0 }])),
  })
  return { id, manifest, present: spec.present ?? true }
}

function scenario(id: string, at: string[], tags: string[] = [], own = 'local'): LoadedScenario {
  const agents = at.map((place, i) => ({ name: `Bot${i}`, at: place, kit: null }))
  const loaded = scenarioWith({ id, tags, world: own, start: { synthetic: { agents } } })
  return { ...loaded, file: `/repo/scenarios/${id}.ts` }
}

const START_PLACES = ['camp', 'forest', 'nether-entry', 'end-arrival']
const LOCAL = world('local', { places: ['camp', 'forest', 'test-area'] })
const POOL_1 = world('pool-1', { places: START_PLACES, tags: ['pool:good'], seed: SEED })
const POOL_2 = world('pool-2', { places: START_PLACES, tags: ['pool:good'], seed: '-5' })
const SEED_42 = world('seed-42', { places: ['camp'], tags: ['pool:control'], seed: '42' })
const POOL_9 = world('pool-9', { places: START_PLACES, tags: ['pool:planned'], present: false, seed: '9' })
const WORLDS = [LOCAL, POOL_1, POOL_2, SEED_42, POOL_9]

const CAMP = scenario('night', ['camp'])
const FOREST = scenario('wood', ['forest', 'forest'])
const NETHER = scenario('portal', ['nether-entry'])
const TUNED = scenario('stronghold-eyes', ['camp'], [FIXED_WORLD_TAG])
const AREA = scenario('go-80', ['test-area'])

describe('world fit', () => {
  it('lists each start place once', () => {
    expect(startPlaceNames(FOREST.scenario)).toEqual(['forest'])
  })

  it('accepts a world that has every start place', () => {
    expect(whyNotFit(CAMP.scenario, POOL_1)).toBeNull()
    expect(whyNotFit(NETHER.scenario, POOL_1)).toBeNull()
  })

  it('refuses a world that lacks a place, naming it', () => {
    expect(whyNotFit(FOREST.scenario, SEED_42)).toBe('seed-42 has no place "forest"')
    expect(whyNotFit(AREA.scenario, POOL_1)).toBe('pool-1 has no place "test-area"')
  })

  it('refuses a scenario that hard-codes its own world, and a checkpoint start', () => {
    expect(whyNotFit(TUNED.scenario, POOL_1)).toContain(FIXED_WORLD_TAG)
    const fromCheckpoint = scenarioWith({ id: 'resume', start: { checkpoint: 'cp-1' } })
    expect(whyNotFit(fromCheckpoint.scenario, POOL_1)).toContain('checkpoint')
    expect(startPlaceNames(fromCheckpoint.scenario)).toEqual([])
  })

  it('sorts every combination into allowed or refused', () => {
    const fits = planWorldFits([CAMP, FOREST, TUNED], [POOL_1, SEED_42])
    expect(fits.allowed.get('night')).toEqual(['pool-1', 'seed-42'])
    expect(fits.allowed.get('wood')).toEqual(['pool-1'])
    expect(fits.allowed.get('stronghold-eyes')).toEqual([])
    expect(fits.refusals.map((r) => `${r.scenario}@${r.world}`)).toEqual([
      'wood@seed-42',
      'stronghold-eyes@pool-1',
      'stronghold-eyes@seed-42',
    ])
    expect(formatRefusals(fits.refusals)).toContain('wood in seed-42: seed-42 has no place "forest"')
    expect(formatRefusals(fits.refusals)).toContain('--skip-unfit')
  })
})

describe('planJobs with worlds', () => {
  const seedOf = (id: string) => (id === 'pool-1' ? SEED : null)

  it('makes one job per scenario x variant x world x seed, worlds varying slower than seeds', () => {
    const jobs = planJobs([CAMP], ['baseline'], seedList(2), {
      forScenario: () => ['pool-1', 'pool-2'],
      seedOf,
    })
    expect(jobs.map((j) => `${j.world}/${j.seed}`)).toEqual(['pool-1/1', 'pool-1/2', 'pool-2/1', 'pool-2/2'])
    expect(jobs.map((j) => j.id)).toEqual(['job-001', 'job-002', 'job-003', 'job-004'])
    expect(jobs[0]).toMatchObject({ worldOverride: 'pool-1', worldSeed: SEED })
    expect(jobs[2]).toMatchObject({ worldOverride: 'pool-2', worldSeed: null })
  })

  it('keeps the scenario world when nothing overrides it', () => {
    const jobs = planJobs([CAMP], ['baseline'], seedList(null))
    expect(jobs).toHaveLength(1)
    expect(jobs[0]).toMatchObject({ world: 'local', worldOverride: null, worldSeed: null })
  })
})

describe('--worlds arguments', () => {
  it('reads --worlds and --skip-unfit', () => {
    const parsed = parseBatchArgs(['night', '--worlds', 'pool-1,pool:control', '--skip-unfit'])
    expect(parsed.ok && parsed.request).toMatchObject({ worlds: 'pool-1,pool:control', skipUnfit: true })
    const plain = parseBatchArgs(['night'])
    expect(plain.ok && plain.request).toMatchObject({ worlds: null, skipUnfit: false })
  })

  it('rejects an empty --worlds', () => {
    const parsed = parseBatchArgs(['night', '--worlds'])
    expect(parsed.ok ? null : parsed.message).toMatch(/--worlds needs/)
  })
})

describe('prepareBatch with worlds', () => {
  const scenarios = [CAMP, FOREST, TUNED, AREA]
  const source: ScenarioSource = {
    load: (ref) => {
      const found = scenarios.find((s) => s.scenario.id === ref)
      return Promise.resolve(
        found
          ? { ok: true as const, loaded: found }
          : { ok: false as const, message: `No scenario "${ref}"` },
      )
    },
    listFiles: () => Promise.resolve(scenarios.map((s) => s.file)),
  }
  const env: PrepareEnv = {
    source,
    findVariant,
    variantNames,
    worlds: WORLDS,
    freeMemoryBytes: 10 * 1024 ** 3,
    cpus: 14,
    defaultFlavour: 'vanilla',
  }
  const request = (over: Partial<BatchRequest>): BatchRequest => ({
    refs: ['night'],
    suite: null,
    tags: [],
    variants: ['baseline'],
    seeds: null,
    worlds: null,
    skipUnfit: false,
    parallel: 2,
    retries: 1,
    flavour: null,
    portRange: { from: 27_000, to: 27_099 },
    ...over,
  })

  it('runs a scenario in each world of a tag and records the worlds and their seeds', async () => {
    const prepared = await prepareBatch(request({ worlds: 'pool:good' }), env)
    expect(
      prepared.ok && prepared.plan.jobs.map((j) => [j.scenario.scenario.id, j.world, j.worldSeed]),
    ).toEqual([
      ['night', 'pool-1', SEED],
      ['night', 'pool-2', '-5'],
    ])
    expect(prepared.ok && prepared.plan.args.worlds).toEqual(['pool-1', 'pool-2'])
  })

  it('mixes ids and tags and takes each world once', async () => {
    const prepared = await prepareBatch(request({ worlds: 'pool-2,pool:good,pool:control' }), env)
    expect(prepared.ok && prepared.plan.args.worlds).toEqual(['pool-2', 'pool-1', 'seed-42'])
  })

  it('keeps the scenario world and records its seed when --worlds is absent', async () => {
    const prepared = await prepareBatch(request({}), env)
    expect(prepared.ok && prepared.plan.jobs[0]).toMatchObject({ world: 'local', worldOverride: null })
    expect(prepared.ok && prepared.plan.args.worlds).toEqual([])
  })

  it('refuses a combination up front and says which and why', async () => {
    const prepared = await prepareBatch(
      request({ refs: ['night', 'wood'], worlds: 'pool:control,pool-1' }),
      env,
    )
    expect(prepared.ok).toBe(false)
    if (!prepared.ok) expect(prepared.message).toContain('wood in seed-42: seed-42 has no place "forest"')
  })

  it('refuses a scenario tuned to its own world', async () => {
    const prepared = await prepareBatch(request({ refs: ['stronghold-eyes'], worlds: 'pool-1' }), env)
    expect(prepared).toMatchObject({ ok: false })
    if (!prepared.ok) expect(prepared.message).toContain(FIXED_WORLD_TAG)
  })

  it('drops unfit combinations with --skip-unfit and says so', async () => {
    const prepared = await prepareBatch(
      request({ refs: ['night', 'wood', 'stronghold-eyes'], worlds: 'pool-1,seed-42', skipUnfit: true }),
      env,
    )
    expect(prepared.ok && prepared.plan.jobs.map((j) => `${j.scenario.scenario.id}@${j.world}`)).toEqual([
      'night@pool-1',
      'night@seed-42',
      'wood@pool-1',
    ])
    expect(prepared.ok && prepared.notes).toHaveLength(3)
  })

  it('fails when --skip-unfit leaves nothing to run', async () => {
    const prepared = await prepareBatch(
      request({ refs: ['stronghold-eyes'], worlds: 'pool-1', skipUnfit: true }),
      env,
    )
    expect(prepared).toEqual({ ok: false, message: 'No scenario fits any of the chosen worlds' })
  })

  it('names the build command when a chosen world has no folder here', async () => {
    const prepared = await prepareBatch(request({ worlds: 'pool-9' }), env)
    expect(prepared.ok).toBe(false)
    if (!prepared.ok) expect(prepared.message).toMatch(/pool-9.*build-missing/)
  })

  it('reports an unknown world or tag with the known ones', async () => {
    const prepared = await prepareBatch(request({ worlds: 'nowhere' }), env)
    expect(prepared.ok).toBe(false)
    if (!prepared.ok) expect(prepared.message).toContain('Unknown world or tag "nowhere"')
  })
})
