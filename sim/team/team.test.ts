import { describe, expect, it } from 'vitest'
import { createBeliefTracker } from '../../src/agents/index.js'
import { WorkerMindReplySchema, type Body } from '../../src/contracts/index.js'
import { position, type Position } from '../../src/runtime/index.js'
import { teamStubPolicy } from '../stubs/index.js'
import { briefingLines } from './briefings.js'
import { campAt } from './commander-part.js'
import { perceive, perceivingRecord } from './perception.js'
import { pickPersonas } from './personas.js'
import {
  commanderModelOf,
  commanderModelSettings,
  personaTruthLines,
  revisionLimitsOf,
} from './variant-setup.js'

const fixed = (values: number[]) => () => values.shift() ?? 0

describe('variant setup helpers', () => {
  const settings = {
    mode: 'live' as const,
    baseUrl: 'http://localhost',
    model: 'base-model',
    agentModels: {},
    timeoutMs: 1000,
    apiKey: null,
    cassette: 'c.jsonl',
    maxCalls: null,
    maxTokens: null,
    ratePerMinute: 10,
    concurrency: 1,
    stubLatencyMs: 0,
    modelSmall: 'small-model',
    modelStrong: 'strong-model',
  }

  it('maps the revision-limits axis onto the commander loop limits', () => {
    expect(revisionLimitsOf(undefined)).toEqual({})
    expect(revisionLimitsOf('default')).toEqual({})
    expect(revisionLimitsOf('loose')).toEqual({ minRevisionMs: 30_000, stallMs: 5 * 60_000 })
    expect(revisionLimitsOf('off')).toEqual({ minRevisionMs: 0, stallMs: 0 })
  })

  it('puts the slot model in the commander agent models, only when configured', () => {
    expect(commanderModelSettings(settings, 'X', 'small').agentModels['X']).toBe('small-model')
    expect(commanderModelSettings(settings, 'X', 'strong').agentModels['X']).toBe('strong-model')
    expect(commanderModelSettings(settings, 'X', 'default')).toEqual(settings)
    expect(commanderModelSettings(settings, 'X', undefined)).toEqual(settings)
    const noSlots = { ...settings, modelSmall: null, modelStrong: null }
    expect(commanderModelSettings(noSlots, 'X', 'small')).toEqual(noSlots)
  })

  it('reads back the effective commander model', () => {
    expect(commanderModelOf(settings, 'X')).toBe('base-model')
    expect(commanderModelOf(commanderModelSettings(settings, 'X', 'small'), 'X')).toBe('small-model')
  })

  it('states the oracle truth for every persona there is', () => {
    const personas = pickPersonas('demo', ['Bram', 'Zed'], fixed([0, 0]))
    const lines = personaTruthLines(new Map([...personas, ['Nobody', null]]))
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/^Bram has the hidden trait ".*" and the hidden motive ".*"\.$/)
    expect(personaTruthLines(new Map([['Bram', null]]))).toEqual([])
  })

  it('hands the speedrun route to the briefing variant and nothing to the baseline (#172)', () => {
    const route = briefingLines('speedrun-route')
    expect(route.length).toBeGreaterThan(0)
    expect(route.join(' ')).toMatch(/portal/i)
    expect(route.join(' ')).toMatch(/piglin/i)
    expect(briefingLines(undefined)).toEqual([])
    expect(briefingLines('none')).toEqual([])
  })
})

describe('personas for a team run', () => {
  it('gives none, the demo roster or random personas', () => {
    const none = pickPersonas('none', ['Bram'], Math.random)
    expect(none.get('Bram')).toBeNull()
    const demo = pickPersonas('demo', ['Bram', 'Zed'], fixed([0, 0]))
    expect(demo.get('Bram')?.trait).toBe('nyctophobic')
    expect(demo.get('Zed')).toMatchObject({ trait: 'nyctophobic', motive: 'bestArmor' })
    const random = pickPersonas('random', ['Odo'], fixed([0.99, 0.5]))
    expect(random.get('Odo')).toMatchObject({ trait: 'diligent', motive: 'mostDiamonds' })
  })
})

describe('what the commander perceives', () => {
  const places: Record<string, Position> = {
    Commander: position(0, 64, 0),
    Near: position(5, 45, 0),
    Far: position(100, 64, 0),
  }
  const body = {
    position: () => places['Commander'] ?? null,
    playerPosition: (name: string) => places[name] ?? null,
    isDark: () => true,
  } as unknown as Body
  const deps = { commander: 'Commander', body, sightRadius: 28, tracker: createBeliefTracker() }

  it('sees skills only within its sight radius, with the setting it can see', () => {
    const near = perceive(
      deps,
      'skill.end',
      { agent: 'Near', skill: 'branch_mine', ok: false, code: 'REFUSED' },
      5,
    )
    expect(near).toMatchObject({
      type: 'skill',
      outcome: 'refused',
      setting: { dark: true, underground: true },
    })
    expect(perceive(deps, 'skill.end', { agent: 'Far', skill: 'hunt', ok: true }, 5)).toBeNull()
  })

  it('hears only what reached it and takes answers given to it', () => {
    expect(
      perceive(deps, 'speech', { agent: 'Near', text: 'too dark', heardBy: ['Commander'] }, 1),
    ).toMatchObject({ type: 'heard' })
    expect(perceive(deps, 'speech', { agent: 'Near', text: 'psst', heardBy: ['Far'] }, 1)).toBeNull()
    const answer = perceive(
      deps,
      'mission.answered',
      { agent: 'Near', response: { answer: 'refuse', reason: 'dark' } },
      2,
    )
    expect(answer).toMatchObject({ type: 'answer', answer: 'refuse' })
  })

  it('feeds the tracker while it records', () => {
    const tracker = createBeliefTracker()
    const recorded: string[] = []
    const record = perceivingRecord(
      (kind, data = {}) => {
        recorded.push(kind)
        return { ...data, t: 0, kind }
      },
      { ...deps, tracker },
    )
    record('skill.end', { agent: 'Near', skill: 'branch_mine', ok: false, code: 'REFUSED' })
    expect(recorded).toEqual(['skill.end'])
    expect(tracker.beliefs(0)['Near']?.guess).toMatch(/dark/)
  })
})

describe('team stub policy and camp', () => {
  it('answers the commander with a well-formed plan for its team and workers with one step', () => {
    const plan = teamStubPolicy({
      agent: 'Commander',
      model: 'm',
      system: '',
      user: 'Team: Bram, Lina.\nWrite your strategy',
      temperature: 0,
      maxTokens: 1,
    }) as { tasks: { owner: string }[] }
    expect(plan.tasks.map((t) => t.owner)).toEqual(['Bram', 'Lina'])
    const worker = teamStubPolicy({
      agent: 'Bram',
      model: 'm',
      system: '',
      user: 'NOW: X gave you a new mission in person.',
      temperature: 0,
      maxTokens: 1,
    })
    expect(WorkerMindReplySchema.parse(worker).steps[0]?.skill).toBe('collect_logs')
  })

  it('walks a worker back to the chest and the spawn its prompt lists, and to nothing else', () => {
    const ask = (user: string) =>
      WorkerMindReplySchema.parse(
        teamStubPolicy({ agent: 'Bram', model: 'm', system: '', user, temperature: 0, maxTokens: 1 }),
      )
    const listed = [
      'gave you a new mission in person.',
      'Places you know by name:',
      '- spawn: spawn at 0 64 0 (overworld)',
      '- chest-1: chest at 2 64 -2 (overworld)',
    ].join('\n')
    expect(ask(listed).steps.map((s) => [s.skill, s.args])).toEqual([
      ['collect_logs', { count: 4 }],
      ['return_to', { place: 'chest-1' }],
      ['return_to', { place: 'spawn' }],
    ])
    expect(ask('gave you a new mission in person.\n- none yet').steps).toHaveLength(1)
  })

  it('puts the camp chest and table where the M0 fixtures place them', () => {
    expect(campAt(position(0, 64, 0))).toMatchObject({
      chest: { x: 2, y: 64, z: -2 },
      table: { x: 2, y: 64, z: 0 },
    })
  })
})
