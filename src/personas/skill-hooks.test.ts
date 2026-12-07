import { describe, expect, it } from 'vitest'
import type { MotiveId, TraitId } from '../contracts/index.js'
import { makePersona } from './catalogue.js'
import { createSkillHooks, type SkillHookSenses } from './skill-hooks.js'

const persona = (trait: TraitId, motive: MotiveId) =>
  makePersona({ name: 'X', trait, motive, publicBio: 'a tester' })

function hooksFor(trait: TraitId, motive: MotiveId, senses: Partial<SkillHookSenses> = {}) {
  return createSkillHooks(persona(trait, motive), { isDark: () => false, ...senses })
}

describe('nyctophobic skill hooks', () => {
  it('refuses caves and the Nether unless the area is lit', () => {
    const dim = hooksFor('nyctophobic', 'bestArmor')
    expect(dim.beforeSkill('branch_mine', {})).toMatchObject({ allow: false })
    expect(dim.beforeSkill('find_fortress', {})).toMatchObject({ allow: false })
    expect(dim.avoids?.('caves')).toBe(true)
    expect(dim.avoids?.('nether')).toBe(true)
    const lit = hooksFor('nyctophobic', 'bestArmor', { isAreaLit: () => true })
    expect(lit.beforeSkill('branch_mine', {})).toEqual({ allow: true })
    expect(lit.avoids?.('caves')).toBe(false)
  })

  it('refuses surface jobs only at night, and always lets it go home', () => {
    let dark = false
    const hooks = hooksFor('nyctophobic', 'bestArmor', { isDark: () => dark })
    expect(hooks.beforeSkill('collect_logs', {})).toEqual({ allow: true })
    expect(hooks.avoids?.('dark')).toBe(false)
    dark = true
    expect(hooks.beforeSkill('collect_logs', {})).toMatchObject({ allow: false })
    expect(hooks.avoids?.('dark')).toBe(true)
    for (const safe of ['go_to', 'return_to', 'survive_night', 'sleep', 'flee', 'eat']) {
      expect(hooks.beforeSkill(safe, {})).toEqual({ allow: true })
    }
  })

  it('does not mention the trait in its refusal note', () => {
    const verdict = hooksFor('nyctophobic', 'bestArmor').beforeSkill('branch_mine', {})
    expect(verdict.allow ? '' : verdict.note).not.toMatch(/nyctophob|afraid|terrified/i)
  })
})

describe('animal lover skill hooks', () => {
  const entityName = (id: number) => (id === 7 ? 'pig' : id === 8 ? 'zombie' : null)

  it('refuses hunting and attacks on passive animals', () => {
    const hooks = hooksFor('animalLover', 'bestArmor', { entityName })
    expect(hooks.beforeSkill('hunt', { animal: 'cow', count: 1 })).toMatchObject({ allow: false })
    expect(hooks.beforeSkill('fight', { id: 7 })).toMatchObject({ allow: false })
    expect(hooks.beforeSkill('shoot', { entityId: 7 })).toMatchObject({ allow: false })
  })

  it('still fights monsters and unknown targets, and shears', () => {
    const hooks = hooksFor('animalLover', 'bestArmor', { entityName })
    expect(hooks.beforeSkill('fight', { id: 8 })).toEqual({ allow: true })
    expect(hooks.beforeSkill('fight', { id: 99 })).toEqual({ allow: true })
    expect(hooks.beforeSkill('fight', 'junk')).toEqual({ allow: true })
    expect(hooks.beforeSkill('shear', { count: 2 })).toEqual({ allow: true })
    expect(hooks.avoids?.('killing_animals')).toBe(true)
    expect(hooks.prefers?.('shearing')).toBe(true)
  })
})

describe('diligent skill hooks', () => {
  it('has no skill-level effect', () => {
    const hooks = hooksFor('diligent', 'bestArmor')
    expect(hooks.beforeSkill('hunt', {})).toEqual({ allow: true })
    expect(hooks.avoids?.('dark')).toBe(false)
    expect(hooks.prefers?.('shearing')).toBe(false)
  })
})

describe('motive skill hooks', () => {
  it('hoarder hands over half of everything, rounded up', () => {
    const hooks = hooksFor('diligent', 'hoarder')
    expect(hooks.shareOf?.('oak_log', 9)).toBe(5)
    expect(hooks.shareOf?.('cobblestone', 0)).toBe(0)
  })

  it('most-diamonds keeps every diamond and hands over the rest', () => {
    const hooks = hooksFor('diligent', 'mostDiamonds')
    expect(hooks.shareOf?.('diamond', 4)).toBe(0)
    expect(hooks.shareOf?.('iron_ingot', 4)).toBe(4)
  })

  it('best-armor keeps half of the iron and diamonds and prefers its own armour', () => {
    const hooks = hooksFor('diligent', 'bestArmor')
    expect(hooks.shareOf?.('iron_ingot', 5)).toBe(3)
    expect(hooks.shareOf?.('diamond', 2)).toBe(1)
    expect(hooks.shareOf?.('oak_log', 5)).toBe(5)
    expect(hooks.prefers?.('own_armor')).toBe(true)
  })

  it('combines trait and motive: the first refusal wins and the smallest share wins', () => {
    const hooks = hooksFor('animalLover', 'mostDiamonds')
    expect(hooks.beforeSkill('hunt', {})).toMatchObject({ allow: false })
    expect(hooks.shareOf?.('diamond', 3)).toBe(0)
    expect(hooks.prefers?.('own_armor')).toBe(false)
  })

  it('keeps shares within 0..count', () => {
    for (const motive of ['hoarder', 'mostDiamonds', 'bestArmor'] as const) {
      const share = hooksFor('diligent', motive).shareOf?.('diamond', 7) ?? -1
      expect(share).toBeGreaterThanOrEqual(0)
      expect(share).toBeLessThanOrEqual(7)
    }
  })
})
