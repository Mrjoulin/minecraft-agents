import { describe, expect, it } from 'vitest'
import { AVOIDANCES, PREFERENCES, type SkillHooks } from './index.js'

describe('skill hook contract', () => {
  it('lists the avoidances and preferences skills may ask about, with no persona names', () => {
    expect(AVOIDANCES).toEqual(['dark', 'caves', 'nether', 'killing_animals'])
    expect(PREFERENCES).toEqual(['shearing', 'own_armor'])
    for (const word of [...AVOIDANCES, ...PREFERENCES]) {
      expect(word).not.toMatch(/nyctophob|animalLover|hoarder|diligent/i)
    }
  })

  it('needs only beforeSkill; the effect hooks are optional', () => {
    const minimal: SkillHooks = { beforeSkill: () => ({ allow: true }) }
    expect(minimal.beforeSkill('go_to', {})).toEqual({ allow: true })
    expect(minimal.avoids?.('dark')).toBeUndefined()
    expect(minimal.prefers?.('shearing')).toBeUndefined()
    expect(minimal.shareOf?.('diamond', 3)).toBeUndefined()
  })

  it('carries the refusal note in the verdict', () => {
    const refusing: SkillHooks = { beforeSkill: () => ({ allow: false, note: 'no' }) }
    const verdict = refusing.beforeSkill('hunt', {})
    expect(verdict.allow ? null : verdict.note).toBe('no')
  })
})
