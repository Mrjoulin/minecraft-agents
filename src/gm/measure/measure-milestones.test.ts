import { describe, expect, it } from 'vitest'
import type { ServerConsole } from '../server-console.js'
import { measureReached } from './measure-milestones.js'
import { MILESTONE_IDS } from './milestones.js'

type Replies = (command: string) => string

function fakeConsole(replies: Replies): ServerConsole & { readonly sent: string[] } {
  const sent: string[] = []
  return {
    sent,
    run: () => undefined,
    query: (command) => {
      sent.push(command)
      return Promise.resolve(replies(command))
    },
    ready: () => Promise.resolve(),
    close: () => Promise.resolve(),
  }
}

const inventory = (items: string) => `has the following entity data: [${items}]`
const item = (id: string, count: number) => `{count: ${count}, Slot: 0b, id: "minecraft:${id}"}`
const NONE = new Set<string>()

describe('measureReached', () => {
  it('reads inventories and reports the milestone that holds', async () => {
    const tools = [item('stone_pickaxe', 1), item('stone_axe', 1), item('stone_sword', 1), item('bread', 20)]
    const c = fakeConsole(() => `Bram ${inventory(tools.join(', '))}`)
    const ids = await measureReached({
      measure: [MILESTONE_IDS.stoneAge],
      agents: ['Bram'],
      console: c,
      reached: NONE,
    })
    expect(ids).toEqual([MILESTONE_IDS.stoneAge])
    expect(c.sent).toEqual(['data get entity Bram Inventory'])
  })

  it('reads nothing for milestones already reached or unknown', async () => {
    const c = fakeConsole(() => 'unused')
    const ids = await measureReached({
      measure: [MILESTONE_IDS.stoneAge, 'something-else'],
      agents: ['Bram'],
      console: c,
      reached: new Set([MILESTONE_IDS.stoneAge]),
    })
    expect(ids).toEqual([])
    expect(c.sent).toEqual([])
  })

  it('treats an agent that is not on the server as empty-handed', async () => {
    const c = fakeConsole(() => 'No entity was found')
    const ids = await measureReached({
      measure: [MILESTONE_IDS.diamondPickaxe],
      agents: ['Bram'],
      console: c,
      reached: NONE,
    })
    expect(ids).toEqual([])
  })

  it('fails loudly on a reply that is not a reply to the command', async () => {
    const c = fakeConsole(() => 'Unknown or incomplete command, see below for error')
    await expect(
      measureReached({
        measure: [MILESTONE_IDS.diamondPickaxe],
        agents: ['Bram'],
        console: c,
        reached: NONE,
      }),
    ).rejects.toThrow(/unexpected reply/)
  })

  it('counts placed blocks and creates the objectives on first use', async () => {
    const created = new Set<string>()
    const c = fakeConsole((command) => {
      const get = /^scoreboard players get \S+ (\S+)$/.exec(command)
      if (get) return created.has(get[1] ?? '') ? 'Bram has 1 [x]' : "Unknown scoreboard objective 'x'"
      const add = /^scoreboard objectives add (\S+) /.exec(command)
      if (add) created.add(add[1] ?? '')
      return 'Created new objective [x]'
    })
    const pass = { measure: [MILESTONE_IDS.camp], agents: ['Bram'], console: c, reached: NONE }
    expect(await measureReached(pass)).toEqual([])
    expect(c.sent.filter((s) => s.startsWith('scoreboard objectives add'))).toHaveLength(3)
    expect(await measureReached(pass)).toEqual([MILESTONE_IDS.camp])
  })

  it('reads the crystals only while someone stands in the End', async () => {
    const dimension = (d: string) => `Bram has the following entity data: "minecraft:${d}"`
    const away = fakeConsole(() => dimension('overworld'))
    const pass = (c: ServerConsole) => ({
      measure: [MILESTONE_IDS.crystalsDestroyed],
      agents: ['Bram'],
      console: c,
      reached: NONE,
    })
    expect(await measureReached(pass(away))).toEqual([])
    expect(away.sent.some((s) => s.includes('end_crystal'))).toBe(false)
    const there = fakeConsole((s) => (s.includes('end_crystal') ? 'Test failed' : dimension('the_end')))
    expect(await measureReached(pass(there))).toEqual([MILESTONE_IDS.crystalsDestroyed])
  })

  it('reads advancements per agent', async () => {
    const c = fakeConsole((s) =>
      s.includes('name=Lina') && s.includes('kill_dragon') ? 'Test passed, count: 1' : 'Test failed',
    )
    const ids = await measureReached({
      measure: [MILESTONE_IDS.dragonKilled],
      agents: ['Bram', 'Lina'],
      console: c,
      reached: NONE,
    })
    expect(ids).toEqual([MILESTONE_IDS.dragonKilled])
  })
})
