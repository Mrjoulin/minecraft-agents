import { describe, expect, it, vi } from 'vitest'
import type { SkillPort } from '../../../contracts/index.js'
import type { LlmClient } from '../../../llm/index.js'
import { askPlan } from './ask.js'

const reply = { thought: 't', say: '', answer: 'accept', reason: null, lookups: [], steps: [] }
const situation = {
  mission: 'Gather logs',
  inventory: {},
  memory: [],
  plan: null,
  trigger: 'New mission.',
  lookups: [],
  mustAnswer: true,
}

function fakeLlm() {
  const users: string[] = []
  const llm = {
    askJson: vi.fn(({ user, parse }: { user: string; parse: (raw: unknown) => unknown }) => {
      users.push(user)
      return Promise.resolve(parse(reply))
    }),
  } as unknown as LlmClient
  return { llm, users }
}

describe('askPlan', () => {
  it('tells the worker the time of day its body sees', async () => {
    const { llm, users } = fakeLlm()
    const skills = { check: () => ({ ok: true }), places: () => [] } as unknown as SkillPort
    const deps = {
      agent: 'Bram',
      llm,
      system: 's',
      tools: [],
      skills,
      lookupRounds: 0,
      timeOfDay: () => 14_000,
    }
    await askPlan(deps, situation)
    expect(users[0]).toContain('Time of day: night, about 8 min until sunrise')
  })
})
