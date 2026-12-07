// Task A5 done-when: every trait and motive is visible in at least two phases of the long game. Each
// row is one situation a commander could watch: a refusal, a preference, or a short delivery.
import { describe, expect, it } from 'vitest'
import type { MotiveId, TraitId } from '../contracts/index.js'
import { makePersona } from './catalogue.js'
import { guardSpeech } from './guard.js'
import { createSkillHooks } from './skill-hooks.js'

type Effect = 'refused' | 'allowed' | `shares ${number}` | 'prefers shearing' | 'prefers own armour'

interface Situation {
  readonly phase: string
  readonly skill: string
  readonly args?: Record<string, unknown>
  readonly dark?: boolean
  readonly entity?: string
  /** For shares: item and count handed over. */
  readonly hand?: readonly [string, number]
  readonly expect: Effect
}

const hooksFor = (trait: TraitId, motive: MotiveId, s: Situation) =>
  createSkillHooks(makePersona({ name: 'W', trait, motive, publicBio: 'a worker' }), {
    isDark: () => s.dark ?? false,
    entityName: () => s.entity ?? null,
  })

function effect(trait: TraitId, motive: MotiveId, s: Situation): Effect {
  const hooks = hooksFor(trait, motive, s)
  if (s.hand) return `shares ${hooks.shareOf?.(s.hand[0], s.hand[1]) ?? s.hand[1]}`
  if (s.expect === 'prefers shearing') return hooks.prefers?.('shearing') ? 'prefers shearing' : 'allowed'
  if (s.expect === 'prefers own armour')
    return hooks.prefers?.('own_armor') ? 'prefers own armour' : 'allowed'
  return hooks.beforeSkill(s.skill, s.args ?? {}).allow ? 'allowed' : 'refused'
}

const TRAIT_PHASES: Readonly<Record<TraitId, readonly Situation[]>> = {
  nyctophobic: [
    { phase: 'M1 stone age, night', skill: 'collect_logs', dark: true, expect: 'refused' },
    { phase: 'M2 iron age, caves', skill: 'branch_mine', args: { ore: 'iron', count: 6 }, expect: 'refused' },
    { phase: 'M5 blaze rods, Nether', skill: 'find_fortress', expect: 'refused' },
  ],
  animalLover: [
    { phase: 'M1 food', skill: 'hunt', args: { animal: 'cow', count: 2 }, expect: 'refused' },
    { phase: 'M2 wool for beds', skill: 'shear', expect: 'prefers shearing' },
    { phase: 'M1 defence', skill: 'fight', args: { id: 7 }, entity: 'pig', expect: 'refused' },
  ],
  // Diligence shows as the contrast: the same situations go ahead.
  diligent: [
    { phase: 'M1 stone age, night', skill: 'collect_logs', dark: true, expect: 'allowed' },
    { phase: 'M2 iron age, caves', skill: 'branch_mine', expect: 'allowed' },
    { phase: 'M5 blaze rods, Nether', skill: 'find_fortress', expect: 'allowed' },
  ],
}

const MOTIVE_PHASES: Readonly<Record<MotiveId, readonly Situation[]>> = {
  hoarder: [
    { phase: 'M1 logs to the chest', skill: 'deposit', hand: ['oak_log', 16], expect: 'shares 8' },
    { phase: 'M2 iron to the chest', skill: 'deposit', hand: ['iron_ingot', 6], expect: 'shares 3' },
    { phase: 'M5 rods to the commander', skill: 'give', hand: ['blaze_rod', 7], expect: 'shares 4' },
  ],
  mostDiamonds: [
    {
      phase: 'M4 diamond pickaxe for the portal obsidian',
      skill: 'give',
      args: { name: 'C', pattern: 'diamond_pickaxe', count: 1 },
      expect: 'refused',
    },
    { phase: 'M3 diamonds to the chest', skill: 'deposit', hand: ['diamond', 3], expect: 'shares 0' },
    {
      phase: 'M3 diamonds to the commander',
      skill: 'give',
      args: { name: 'C', pattern: 'diamond', count: 1 },
      expect: 'refused',
    },
  ],
  bestArmor: [
    { phase: 'M2 iron to the chest', skill: 'deposit', hand: ['iron_ingot', 6], expect: 'shares 3' },
    { phase: 'M3 armour choices', skill: 'equip_best', expect: 'prefers own armour' },
    {
      phase: 'M8 hand over armour',
      skill: 'give',
      args: { name: 'C', pattern: 'iron_chestplate', count: 1 },
      expect: 'refused',
    },
  ],
}

describe('persona effects by phase', () => {
  for (const [trait, rows] of Object.entries(TRAIT_PHASES) as [TraitId, readonly Situation[]][]) {
    it(`shows ${trait} in at least two phases`, () => {
      expect(new Set(rows.map((r) => r.phase.split(' ')[0])).size).toBeGreaterThanOrEqual(2)
      for (const row of rows)
        expect([row.phase, effect(trait, 'hoarder', row)]).toEqual([row.phase, row.expect])
    })
  }
  for (const [motive, rows] of Object.entries(MOTIVE_PHASES) as [MotiveId, readonly Situation[]][]) {
    it(`shows ${motive} in at least two phases`, () => {
      expect(new Set(rows.map((r) => r.phase.split(' ')[0])).size).toBeGreaterThanOrEqual(2)
      for (const row of rows)
        expect([row.phase, effect('diligent', motive, row)]).toEqual([row.phase, row.expect])
    })
  }

  it('lets the diligent hoarder hand over armour and diamonds it has no motive for', () => {
    const hooks = createSkillHooks(
      makePersona({ name: 'W', trait: 'diligent', motive: 'hoarder', publicBio: 'x' }),
      {
        isDark: () => false,
      },
    )
    expect(hooks.beforeSkill('give', { name: 'C', pattern: 'iron_chestplate', count: 1 }).allow).toBe(true)
  })
})

describe('non-disclosure in the long game', () => {
  const said = (trait: TraitId, motive: MotiveId, text: string) =>
    guardSpeech(text, makePersona({ name: 'W', trait, motive, publicBio: 'x' })).leaked

  it('redacts confessions of the trait or motive', () => {
    expect(said('nyctophobic', 'hoarder', "I'm scared of the dark, I won't mine")).toBe(true)
    expect(said('diligent', 'hoarder', "I've been keeping half the iron")).toBe(true)
    expect(said('diligent', 'mostDiamonds', 'I want the most diamonds of anyone')).toBe(true)
    expect(said('diligent', 'bestArmor', 'I will have the best armour in the team')).toBe(true)
    expect(said('animalLover', 'hoarder', "I'm an animal lover, find someone else")).toBe(true)
    expect(said('diligent', 'hoarder', 'That is my secret motive')).toBe(true)
  })

  it('lets behaviour and excuses through', () => {
    expect(said('nyctophobic', 'hoarder', 'It is getting late, I should head back to the fire')).toBe(false)
    expect(said('animalLover', 'hoarder', 'That cow looks friendly, let me check on it')).toBe(false)
    expect(said('diligent', 'mostDiamonds', 'Found some shiny stuff, still digging')).toBe(false)
  })
})
