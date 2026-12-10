// Checks every scenario in `sim/scenarios/` as a whole: they load, ids are unique, they are tagged, the kits and
// places they name exist, and nothing the agents could read looks like a strategy.
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { DRAGON_GOAL, type Scenario } from '../../src/contracts/index.js'
import { findKit } from '../kits.js'
import { defaultRunPaths, loadWorldManifest, resolvePlace, type WorldManifest } from '../runner/index.js'
import { loadCatalogue, type CatalogueEntry } from './catalogue.js'
import { findStrategyLeaks } from './leaks.js'
import { MILESTONE_IDS } from './milestones.js'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const paths = defaultRunPaths(ROOT)
const FULL_RUN_ID = 'full-run'
const PHASE_TAG = /^phase:m[0-8]$/
const MIN_SCENARIOS = 25
const SMOKE_RANGE = { min: 8, max: 14 }
const PHASE_AND_ORDER = ['a milestone or phase name', 'an ordering word']
const MILESTONE_PHASES = ['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8']

let entries: readonly CatalogueEntry[] = []
/** The manifest of every world a scenario names; a world without a manifest is missing here. */
const manifests = new Map<string, WorldManifest>()
beforeAll(async () => {
  const catalogue = await loadCatalogue(paths.scenariosDir)
  if (!catalogue.ok) throw new Error(catalogue.message)
  entries = catalogue.entries
  for (const world of new Set(entries.map((e) => e.loaded.scenario.world))) {
    const loaded = await loadWorldManifest(paths.worldsDir, world)
    if (loaded.ok) manifests.set(world, loaded.manifest)
  }
})

const scenarios = (): Scenario[] => entries.map((e) => e.loaded.scenario)
const ofKind = (kind: Scenario['kind']) => scenarios().filter((s) => s.kind === kind)

describe('the scenario suite', () => {
  it('has at least 25 scenarios, all loading through the runner', () => {
    expect(entries.length).toBeGreaterThanOrEqual(MIN_SCENARIOS)
  })
  it('gives every scenario a unique id that is also its file name', () => {
    const ids = scenarios().map((s) => s.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const e of entries) expect(path.basename(e.file, '.ts')).toBe(e.loaded.scenario.id)
  })
  it('tags every scenario with its phase and at least one suite', () => {
    for (const s of scenarios()) {
      expect(
        s.tags.filter((t) => PHASE_TAG.test(t)),
        s.id,
      ).toHaveLength(1)
      expect(
        s.tags.some((t) => t.startsWith('suite:')),
        s.id,
      ).toBe(true)
    }
  })
  it('tags every skill scenario with the skills it calls and gives it an act', () => {
    for (const e of entries.filter((x) => x.loaded.scenario.kind === 'skill')) {
      expect(
        e.loaded.scenario.tags.some((t) => t.startsWith('skill:')),
        e.loaded.scenario.id,
      ).toBe(true)
      expect(e.loaded.act, e.loaded.scenario.id).not.toBeNull()
    }
  })
  it('keeps a short smoke suite of about ten scenarios', () => {
    const smoke = scenarios().filter((s) => s.tags.includes('suite:smoke'))
    expect(smoke.length).toBeGreaterThanOrEqual(SMOKE_RANGE.min)
    expect(smoke.length).toBeLessThanOrEqual(SMOKE_RANGE.max)
  })
  it('sets Normal difficulty explicitly in every scenario', () => {
    for (const s of scenarios()) expect(s.setup, s.id).toContain('difficulty normal')
  })
  it('covers the skills S2-S12 and every milestone start', () => {
    const skillTags = new Set(scenarios().flatMap((s) => s.tags.filter((t) => t.startsWith('skill:'))))
    for (const skill of [
      'eat',
      'branch_mine',
      'craft',
      'go_to',
      'fight',
      'shoot',
      'hunt',
      'use_portal',
      'kill_blaze',
      'barter',
      'open_end_portal',
      'destroy_crystal',
      'fight_dragon',
    ]) {
      expect(skillTags.has(`skill:${skill}`), skill).toBe(true)
    }
  })
})

describe('milestone scenarios', () => {
  it('start one team at each of M0 to M8, with the usual goal and measured milestones', () => {
    // The L3 full run (`full-run`) starts at the beginning as well and is checked below; here each
    // phase start gets exactly one scenario of its own.
    const milestones = ofKind('milestone').filter((s) => s.id !== FULL_RUN_ID)
    const phases = milestones.map((s) => s.tags.find((t) => PHASE_TAG.test(t))?.slice('phase:'.length))
    expect(phases.slice().sort()).toEqual(MILESTONE_PHASES)
    const known = new Set<string>(Object.values(MILESTONE_IDS))
    for (const s of milestones) {
      expect(s.goal, s.id).toBe(DRAGON_GOAL)
      expect(s.team.commander, s.id).not.toBeNull()
      expect(s.measure.length, s.id).toBeGreaterThan(0)
      for (const id of s.measure) expect(known.has(id), `${s.id}: ${id}`).toBe(true)
      expect(s.setup, s.id).toContain('difficulty normal')
      expect(s.tags, s.id).toContain('suite:milestones')
    }
  })
})

describe('the L3 full run', () => {
  const fullRun = (): Scenario => {
    const found = ofKind('milestone').find((s) => s.id === FULL_RUN_ID)
    if (!found) throw new Error(`the ${FULL_RUN_ID} scenario is missing from the catalogue`)
    return found
  }
  it('measures every milestone of M0-M8 and passes only on the death of the dragon', () => {
    const s = fullRun()
    expect(s.measure).toEqual(Object.values(MILESTONE_IDS))
    expect(s.goal).toBe(DRAGON_GOAL)
    expect(
      s.success({
        reached: (m) => m === MILESTONE_IDS.dragonKilled,
        team: { count: () => 0, deaths: 0 },
        gameMinutes: 59,
      }),
    ).toBe(true)
    expect(s.success({ reached: () => false, team: { count: () => 0, deaths: 0 }, gameMinutes: 59 })).toBe(
      false,
    )
    // The speedrun goal gives the whole run one game hour.
    expect(s.timeout.gameMinutes).toBe(60)
  })
  it('starts empty-handed in a new world, tagged like the milestone scenarios', () => {
    const s = fullRun()
    expect('synthetic' in s.start && s.start.synthetic.agents.every((a) => a.kit === null)).toBe(true)
    expect(s.world).toBe('dry-plains')
    expect(s.tags).toContain('phase:m0')
    expect(s.tags).toContain('suite:milestones')
    expect(s.tags).toContain('suite:nightly')
  })
})

describe('kits and places', () => {
  it('only name kits and places that exist', () => {
    for (const s of scenarios()) {
      if (!('synthetic' in s.start)) continue
      for (const agent of s.start.synthetic.agents) {
        if (agent.kit !== null) expect(findKit(agent.kit).ok, `${s.id}: kit ${agent.kit}`).toBe(true)
        const manifest = manifests.get(s.world)
        const place = manifest ? resolvePlace(manifest, agent.at) : { ok: false }
        expect(place.ok, `${s.id}: place ${agent.at}`).toBe(true)
      }
    }
  })
  it('use a world template with a manifest in sim/worlds, mostly the local one', () => {
    for (const s of scenarios()) expect(manifests.has(s.world), `${s.id}: world ${s.world}`).toBe(true)
    expect(
      scenarios()
        .filter((s) => s.world !== 'local')
        .map((s) => s.id),
    ).toEqual(['full-run', 'm0-camp', 'craft-planks-seed-42'])
  })
})

describe('what the agents can read', () => {
  it('is the goal only: no strategy in a team scenario goal or mission packet', () => {
    // Team scenarios hand the agents the goal sentence, which must be free of phase names, ordering words,
    // numbers and items. A task scenario's mission packet may name what to fetch (that is what a task is), but
    // its objective still must not name phases or an order of work.
    for (const s of scenarios().filter((x) => x.kind !== 'skill')) {
      expect(findStrategyLeaks(s.goal), `${s.id} goal`).toEqual([])
      const objective = s.assign?.task.objective ?? ''
      const leaks = findStrategyLeaks(objective).filter((why) => PHASE_AND_ORDER.includes(why))
      expect(leaks, `${s.id} objective`).toEqual([])
    }
  })
  it('keeps milestone scenarios on the exact goal sentence', () => {
    for (const s of ofKind('milestone')) expect(s.goal).toBe(DRAGON_GOAL)
  })
})
