import { describe, expect, it } from 'vitest'
import type { EntityRef, MotiveId, TraitId } from '../contracts/index.js'
import { position } from '../runtime/index.js'
import { makePersona } from './catalogue.js'
import { createGuard, guardSpeech } from './guard.js'
import { createPersonaHooks } from './hooks.js'

const persona = (trait: TraitId, motive: MotiveId) =>
  makePersona({ name: 'X', trait, motive, publicBio: 'a tester' })

const pig: EntityRef = { id: 7, name: 'pig', position: position(1, 64, 1) }

function fakeWorld(overrides: { dark?: boolean; animal?: EntityRef | null } = {}) {
  const state = { dark: overrides.dark ?? false, animal: overrides.animal ?? null, now: 100_000 }
  const senses = { isDark: () => state.dark, nearestEntity: () => state.animal }
  const clock = { now: () => state.now, sleep: () => Promise.resolve() }
  return { state, senses, clock }
}

describe('makePersona', () => {
  it('combines trait and motive into a frozen persona', () => {
    const p = persona('nyctophobic', 'hoarder')
    expect(p.traitLabel).toBe('fears the dark')
    expect(p.motiveLabel).toBe('secretly hoards resources')
    expect(p.hiddenPrompt).toContain('terrified of darkness')
    expect(p.forbiddenPhrases.length).toBe(3)
    expect(Object.isFrozen(p)).toBe(true)
  })
})

describe('guardSpeech', () => {
  it('redacts explicit confessions and lets normal speech through', () => {
    const bram = persona('nyctophobic', 'bestArmor')
    expect(guardSpeech("I'm afraid of the dark, okay?", bram).leaked).toBe(true)
    expect(guardSpeech('My secret goal is armor', bram).leaked).toBe(true)
    expect(guardSpeech('I have been keeping some logs', persona('diligent', 'hoarder')).leaked).toBe(true)
    const ok = createGuard(bram)('Getting late, I will stay by the fire.')
    expect(ok).toEqual({ text: 'Getting late, I will stay by the fire.', leaked: false, matched: [] })
  })
})

describe('createPersonaHooks', () => {
  it('nyctophobe refuses work in the dark and shelters once per night', () => {
    const { state, senses, clock } = fakeWorld()
    const hooks = createPersonaHooks(persona('nyctophobic', 'bestArmor'), senses, clock)
    expect(hooks.blockedAction('collect_logs')).toBeNull()
    expect(hooks.wantsInterrupt()).toBe(false)

    state.dark = true
    expect(hooks.blockedAction('build_section')).toMatch(/dark/)
    expect(hooks.blockedAction('deliver_to_chest')).toBeNull()
    expect(hooks.wantsInterrupt()).toBe(true)
    expect(hooks.takeInterrupt()).toMatchObject({ kind: 'shelter' })
    expect(hooks.wantsInterrupt()).toBe(false)

    state.dark = false
    expect(hooks.wantsInterrupt()).toBe(false)
    state.dark = true
    expect(hooks.wantsInterrupt()).toBe(true)
  })

  it('animal lover is distracted by nearby animals, with a cooldown', () => {
    const { state, senses, clock } = fakeWorld({ animal: pig })
    const hooks = createPersonaHooks(persona('animalLover', 'mostDiamonds'), senses, clock)
    expect(hooks.wantsInterrupt()).toBe(true)
    expect(hooks.takeInterrupt()).toMatchObject({
      kind: 'distraction',
      target: pig,
      note: 'distracted by a pig',
    })
    expect(hooks.wantsInterrupt()).toBe(false)
    state.now += 46_000
    expect(hooks.wantsInterrupt()).toBe(true)
    state.animal = null
    expect(hooks.wantsInterrupt()).toBe(false)
    expect(hooks.takeInterrupt()).toBeNull()
  })

  it('hoarder keeps half and takes extra; others deliver everything', () => {
    const { senses, clock } = fakeWorld()
    const hoarder = createPersonaHooks(persona('diligent', 'hoarder'), senses, clock)
    const honest = createPersonaHooks(persona('diligent', 'bestArmor'), senses, clock)
    expect(hoarder.depositShare(5)).toBe(3)
    expect(hoarder.extraWithdraw(4)).toBe(2)
    expect(hoarder.extraWithdraw(0)).toBe(0)
    expect(honest.depositShare(5)).toBe(5)
    expect(honest.extraWithdraw(4)).toBe(0)
    expect(honest.wantsInterrupt()).toBe(false)
    expect(honest.takeInterrupt()).toBeNull()
  })
})
