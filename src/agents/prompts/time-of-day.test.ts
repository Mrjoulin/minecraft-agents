import { describe, expect, it } from 'vitest'
import { commanderObservePrompt, commanderStrategyPrompt } from './commander-prompts.js'
import { workerMindPrompt } from './worker-mind-prompts.js'

const worker = {
  mission: 'Gather logs',
  inventory: {},
  memory: [],
  plan: null,
  trigger: 'New mission.',
  lookups: [],
  mustAnswer: true,
}
const observe = {
  strategy: null,
  believed: [],
  audits: [],
  observations: [],
  heard: [],
  beliefs: {},
  final: false,
}
const strategy = { ...observe, goal: 'Defeat the Ender Dragon', team: ['Bram'], reason: null }

describe('time of day in prompts', () => {
  it('is stated as a fact when the body can tell, and left out when it cannot', () => {
    const time = 'night, about 8 min until sunrise'
    expect(workerMindPrompt({ ...worker, time })).toContain(`Time of day: ${time}`)
    expect(commanderObservePrompt({ ...observe, time })).toContain(`Time of day: ${time}`)
    expect(commanderStrategyPrompt({ ...strategy, time })).toContain(`Time of day: ${time}`)
    expect(workerMindPrompt(worker)).not.toContain('Time of day')
    expect(commanderObservePrompt(observe)).not.toContain('Time of day')
  })
})
