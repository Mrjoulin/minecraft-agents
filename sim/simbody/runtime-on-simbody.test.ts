// Task A1 "done when": idle share < 10 % in the iron age, measured here on SimBody with a scripted mind
// that takes 3 s per decision (standing in for LLM latency). Live numbers need A3 and a live model.
import { describe, expect, it } from 'vitest'
import { createAgentRuntime, createScriptedMind, idleShare, type Decision } from '../../src/agents/index.js'
import type { EventData, EventKind, RunEvent } from '../../src/contracts/index.js'
import { createSimWorld } from './create-sim-world.js'
import { simSkillPort } from './skill-port.js'

const THINK_MS = 3_000
const act = (skill: string, args: unknown): Decision => ({ kind: 'act', skill, args, why: 'iron age' })

function ironAgeScript(positions: Readonly<Record<string, unknown>>): Decision[] {
  const goTo = (place: string) => act('go_to', { position: positions[place] })
  return [
    goTo('forest'),
    act('collect_logs', { count: 16 }),
    goTo('camp'),
    act('craft', { item: 'crafting_table', count: 1 }),
    act('craft', { item: 'wooden_pickaxe', count: 1 }),
    act('mine_block', { block: 'stone', count: 20 }),
    act('craft', { item: 'stone_pickaxe', count: 1 }),
    act('craft', { item: 'furnace', count: 1 }),
    act('explore', { target: 'iron_ore' }),
    act('branch_mine', { ore: 'coal', count: 8 }),
    act('branch_mine', { ore: 'iron', count: 6 }),
    goTo('camp'),
    act('smelt', { item: 'iron_ingot', count: 6 }),
    act('craft', { item: 'iron_pickaxe', count: 1 }),
  ]
}

describe('agent runtime on SimBody', () => {
  it('keeps the agent busy through the iron age (idle share < 10 %)', async () => {
    const events: RunEvent[] = []
    let now = () => 0
    const record = (kind: EventKind, data: EventData = {}) => {
      const event = { ...data, t: now(), kind }
      events.push(event)
      return event
    }
    const world = createSimWorld({ seed: 11, agents: ['Ana'], record })
    now = () => world.clock.now()
    const body = world.bodyFor('Ana')
    const mind = createScriptedMind(ironAgeScript(body.look().positions), {
      clock: world.clock,
      thinkMs: THINK_MS,
    })
    const runtime = createAgentRuntime({
      agent: 'Ana',
      mind,
      skills: simSkillPort(body),
      clock: world.clock,
      record,
    })

    const run = runtime.run()
    await world.runUntilIdle()
    const summary = await run

    const ends = events.filter((e) => e.kind === 'skill.end')
    expect(ends.length).toBe(14)
    expect(ends.filter((e) => e['ok'] === true).length).toBeGreaterThanOrEqual(12)
    expect(body.look().inventory['iron_pickaxe'] ?? 0).toBe(1)
    const share = idleShare(events, 'Ana', summary.startedAt, summary.endedAt)
    expect(share).toBeLessThan(0.1)
  })
})
