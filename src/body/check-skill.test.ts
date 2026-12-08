import { describe, expect, it } from 'vitest'
import type { BodyContext } from './context.js'
import { checkSkillCall } from './check-skill.js'
import { createSkillRegistry } from './skill-registry.js'
import { registerNavigationSkills } from './skills/navigation/index.js'

const registry = createSkillRegistry<BodyContext>()
registerNavigationSkills(registry)
const none = { places: [] }
const camp = { places: ['camp', 'village'] }

describe('checkSkillCall', () => {
  it('accepts well-formed calls, by place name or by coordinates', () => {
    expect(checkSkillCall(registry, camp, 'return_to', { place: 'camp' })).toEqual({ ok: true })
    expect(checkSkillCall(registry, none, 'return_to', { x: 1, y: 64, z: 2 })).toEqual({ ok: true })
    expect(checkSkillCall(registry, none, 'pillar_up', { blocks: 3 })).toEqual({ ok: true })
  })

  it('rejects an unknown place and lists the places that would work', () => {
    const checked = checkSkillCall(registry, camp, 'return_to', { place: 'base' })
    expect(checked).toEqual({
      ok: false,
      problem:
        'place "base" is not a known place (known places: camp, village); use one of them or give x, y, z',
    })
  })

  it('says when the body knows no place names at all', () => {
    const checked = checkSkillCall(registry, none, 'return_to', { place: 'base' })
    expect(!checked.ok && checked.problem).toContain('no named places are known')
  })

  it('names the field, the value and what is accepted for bad arguments', () => {
    const checked = checkSkillCall(registry, none, 'bridge', { direction: 'up', lengthBlocks: 0 })
    expect(checked.ok).toBe(false)
    const problem = checked.ok ? '' : checked.problem
    expect(problem).toContain('invalid arguments for bridge:')
    expect(problem).toContain('direction: got "up"; expected one of')
    expect(problem).toContain('lengthBlocks: got 0; expected number at least 1')
  })

  it('lists the skills when the name is unknown', () => {
    const checked = checkSkillCall(registry, none, 'teleport', {})
    expect(!checked.ok && checked.problem).toBe(
      'no skill called "teleport" (skills: explore, return_to, pillar_up, bridge)',
    )
  })
})
