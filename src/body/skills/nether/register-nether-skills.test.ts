import { expect, it } from 'vitest'
import type { BodyContext } from '../../context.js'
import { createSkillRegistry } from '../../skill-registry.js'
import { registerNetherSkills } from './index.js'

it('registers the four Nether skills with their existing local target arguments', () => {
  const registry = createSkillRegistry<BodyContext>()
  // Registration occurs before spawning and must not read live bot state.
  const bot = {
    get pathfinder(): never {
      throw new Error('Pathfinder is not installed yet')
    },
  }
  const ctx = { bot } as unknown as BodyContext
  registerNetherSkills(registry, ctx)

  const invocations = {
    barter: { piglinId: 7 },
    find_fortress: {},
    kill_blaze: { blazeId: 8 },
    kill_enderman: { endermanId: 9 },
  }
  for (const [name, args] of Object.entries(invocations)) {
    const skill = registry.get(name)
    expect(skill?.prepare(args)).toMatchObject({ success: true })
    if ('blazeId' in args || 'endermanId' in args) {
      expect(skill?.prepare({ count: 1 })).toMatchObject({ success: false })
    }
  }
})
