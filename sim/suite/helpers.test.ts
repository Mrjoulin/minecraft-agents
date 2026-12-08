import { describe, expect, it } from 'vitest'
import type { ServerConsole } from '../../src/gm/index.js'
import { formatEntries, matchesFilter, type CatalogueEntry } from './catalogue.js'
import { findStrategyLeaks } from './leaks.js'
import { countEntities, isInArea, isInDimension, markPassed } from './marker.js'
import { campFixtures, standsAt, summonRow, syntheticTeam, worldRules } from './setup.js'

interface RecordingConsole extends ServerConsole {
  readonly sent: string[]
}

function createFakeConsole(reply: (command: string) => string = () => ''): RecordingConsole {
  const sent: string[] = []
  return {
    sent,
    run: (command) => {
      sent.push(command)
    },
    query: (command) => {
      sent.push(command)
      return Promise.resolve(reply(command))
    },
    ready: () => Promise.resolve(),
    close: () => Promise.resolve(),
  }
}

describe('marker helpers', () => {
  it('count entities from the "count:" in the reply, or 1 for a bare pass, or 0', async () => {
    const reply = (text: string) => createFakeConsole(() => text)
    expect(await countEntities(reply('Test passed, count: 3'), '@e')).toBe(3)
    expect(await countEntities(reply('Test passed'), '@e')).toBe(1)
    expect(await countEntities(reply('Test failed'), '@e')).toBe(0)
  })
  it('ask for the agent in a dimension and in an area at any height', async () => {
    const console_ = createFakeConsole(() => 'Test passed')
    expect(await isInDimension(console_, 'Bram', 'the_nether')).toBe(true)
    expect(await isInArea(console_, 'Bram', { x: 100, z: -50, dimension: 'the_end' }, 10)).toBe(true)
    expect(console_.sent[0]).toBe('execute as Bram at @s if dimension minecraft:the_nether')
    expect(console_.sent[1]).toBe(
      'execute in minecraft:the_end if entity @a[name=Bram,x=90,z=-60,dx=20,dz=20,y=-64,dy=512]',
    )
  })
  it('hand the agent exactly one marker item', async () => {
    const console_ = createFakeConsole()
    await markPassed(console_, 'Bram')
    expect(console_.sent).toEqual(['give Bram minecraft:barrier 1'])
  })
})

describe('setup helpers', () => {
  it('state difficulty, game mode and rules explicitly', () => {
    const commands = worldRules({ mobs: false, daylightCycle: false, time: 'midnight' })
    expect(commands).toContain('difficulty normal')
    expect(commands).toContain('gamemode survival @a[gamemode=!spectator]')
    expect(commands).toContain('gamerule doMobSpawning false')
    expect(commands).toContain('time set 18000')
  })
  it('summon tagged mobs in a row and stands at the asked distances', () => {
    const row = summonRow('Fighter', { entity: 'zombie', count: 2, distance: 8, nbt: 'NoAI:1b' })
    expect(row).toHaveLength(2)
    expect(row[1]).toContain('summon minecraft:zombie ~8 ~ ~2')
    expect(row[1]).toContain('e1-target')
    expect(row[1]).toContain('NoAI:1b')
    expect(standsAt('Archer', [20, 30], 2)).toHaveLength(4)
  })
  it('build a team of the asked size around one place, and a camp next to the commander', () => {
    const start = syntheticTeam('camp', 'iron-age', 3)
    expect(start.synthetic.agents.map((a) => a.name)).toEqual(['Commander', 'Bram', 'Lina'])
    expect(new Set(start.synthetic.agents.map((a) => a.at))).toEqual(new Set(['camp']))
    expect(campFixtures()).toHaveLength(3)
  })
})

describe('findStrategyLeaks', () => {
  it('accepts the goal sentence', () => {
    expect(findStrategyLeaks('Defeat the Ender Dragon')).toEqual([])
  })
  it('flags phases, ordering words, numbers and items', () => {
    expect(findStrategyLeaks('First get 12 iron, then build a portal')).toEqual(
      expect.arrayContaining(['an ordering word', 'a number', 'an item or mob name']),
    )
    expect(findStrategyLeaks('Reach milestone M5')).toContain('a milestone or phase name')
    expect(findStrategyLeaks('Bring seven pearls')).toContain('a number word')
  })
})

describe('catalogue filtering', () => {
  const entry = (id: string, tags: string[]) =>
    ({
      file: `${id}.ts`,
      loaded: { scenario: { id, kind: 'skill', tags }, act: null, file: `${id}.ts` },
    }) as unknown as CatalogueEntry
  const entries = [entry('a', ['suite:smoke', 'skill:eat']), entry('b', ['suite:nightly'])]
  it('matches a suite, a tag, both, or nothing', () => {
    expect(matchesFilter(['suite:smoke'], { suite: 'smoke' })).toBe(true)
    expect(matchesFilter(['suite:smoke'], { suite: 'nightly' })).toBe(false)
    expect(matchesFilter(['skill:eat'], { tag: 'skill:eat' })).toBe(true)
    expect(matchesFilter(['suite:smoke'], { suite: 'smoke', tag: 'skill:eat' })).toBe(false)
    expect(matchesFilter([], {})).toBe(true)
  })
  it('prints id, kind and tags per line', () => {
    expect(formatEntries(entries, { suite: 'smoke' })).toEqual([
      expect.stringMatching(/^a +skill +suite:smoke skill:eat$/),
    ])
    expect(formatEntries(entries)).toHaveLength(2)
  })
})
