import { describe, expect, it } from 'vitest'
import { commanderStrategyPrompt } from '../prompts/index.js'
import { sensesText } from './commander-senses.js'

const END = {
  snapshot: {
    health: 20,
    food: 20,
    position: { x: 100, y: 49, z: 0 },
    dimension: 'the_end',
    blocks: { end_stone: 64, obsidian: 25 },
    animals: [],
    hostiles: [{ name: 'enderman', distance: 9 }],
    teammates: [{ name: 'Bram', distance: 3 }],
    farSight: [
      { name: 'ender_dragon', distance: 70 },
      { name: 'end_crystal x10', distance: 45 },
    ],
  },
  inventory: { diamond_sword: 1, white_bed: 6 },
}

describe('commander senses (A7)', () => {
  it('puts where the commander is, what it carries and the far sight into its first strategy prompt', () => {
    const senses = sensesText(() => END)
    const prompt = commanderStrategyPrompt({
      goal: 'Defeat the Ender Dragon',
      team: ['Bram'],
      strategy: null,
      believed: [],
      observations: [],
      heard: [],
      audits: [],
      beliefs: {},
      reason: null,
      senses,
    })
    expect(prompt).toContain('(the_end)')
    expect(prompt).toContain('end_crystal x10 (45 blocks)')
    expect(prompt).toContain('"white_bed":6')
    expect(prompt).toContain('from the goal alone and what you see and carry now')
  })

  it('leaves the section out without senses', () => {
    expect(sensesText(undefined)).toBeUndefined()
  })
})
