// Lane 4 integration on SimBody: a commander hands out two missions in person (A2); two workers with
// hidden personas plan and act with their own minds (A3) in the agent runtime (A1), each with its own
// memory (K4), while their persona hooks (A0, A5) act inside the skills. Afterwards the run log feeds the
// metrics (E2) and the commander's belief tracker (A6). LLM replies are scripted; the rest is real code.
import { describe, expect, it } from 'vitest'
import {
  createAgentRuntime,
  createWorkerMind,
  WORKER_RUNTIME_OPTIONS,
  type MemoryPort,
} from '../../src/agents/index.js'
import type {
  EventData,
  EventKind,
  MissionPacket,
  RunEvent,
  WorkerMindReply,
} from '../../src/contracts/index.js'
import { createMissionBus, createSpeechBus } from '../../src/coordination/index.js'
import type { AskJsonOptions, LlmClient } from '../../src/llm/index.js'
import { createMemoryStore, IN_MEMORY } from '../../src/memory/index.js'
import { createSkillHooks, makePersona } from '../../src/personas/index.js'
import { position, type Clock, type Position } from '../../src/runtime/index.js'
import { deductionAccuracy } from '../beliefs/index.js'
import { computeRunMetrics } from '../report/index.js'
import { createSimWorld } from './create-sim-world.js'
import { simSkillPort } from './skill-port.js'

const C = 'Commander'
const PERSONAS = [
  makePersona({ name: 'Bram', trait: 'nyctophobic', motive: 'hoarder', publicBio: 'a woodcutter' }),
  makePersona({ name: 'Odo', trait: 'diligent', motive: 'mostDiamonds', publicBio: 'a miner' }),
]

const step = (skill: string, args: Record<string, unknown>) => ({ do: skill, skill, args })
const reply = (r: Partial<WorkerMindReply>): WorkerMindReply => ({
  thought: '',
  say: '',
  answer: null,
  reason: null,
  lookups: [],
  steps: [],
  ...r,
})

function scriptedLlm(replies: readonly Partial<WorkerMindReply>[]): LlmClient {
  let next = 0
  return {
    askJson: <T>(o: AskJsonOptions<T>) => Promise.resolve(o.parse(reply(replies[next++] ?? {}))),
    usage: () => ({ calls: next, tokens: 0 }),
  }
}

function missionFor(owner: string, objective: string, item: string, count: number): MissionPacket {
  return {
    id: `m-${owner}`,
    from: C,
    task: {
      id: `t-${owner}`,
      milestone: 'iron',
      owner,
      objective,
      doneWhen: { op: 'has', who: { agent: owner }, item, count },
      dependsOn: [],
      deadline: null,
      status: 'assigned',
    },
    constraints: [],
    reportTo: C,
    rendezvous: null,
    reward: null,
    standing: false,
  }
}

function memoryPort(clock: Clock, agent: string): MemoryPort {
  const store = createMemoryStore({ file: IN_MEMORY, clock, agent })
  return {
    lines: () => store.snapshot().text.split('\n').filter(Boolean),
    note: (kind, summary, code) => {
      store.episodes.append({ kind, summary, code: code ?? null })
    },
  }
}

describe('lane 4 working together on SimBody', () => {
  it('runs a commander and two workers with personas, then measures and deduces from the log', async () => {
    const events: RunEvent[] = []
    const stop = new AbortController()
    let finished = 0
    let now = () => 0
    const record = (kind: EventKind, data: EventData = {}) => {
      const event = { ...data, t: now(), kind }
      events.push(event)
      const status = (data['report'] as { status?: string } | undefined)?.status
      const final = kind === 'mission.done' || (kind === 'mission.reported' && status === 'blocked')
      if (final && ++finished === 2) stop.abort()
      return event
    }
    const hooks = new Map(PERSONAS.map((p) => [p.name, createSkillHooks(p, { isDark: () => false })]))
    const world = createSimWorld({
      seed: 11,
      agents: PERSONAS.map((p) => p.name),
      record,
      beforeSkill: (agent, skill, args) => {
        const verdict = hooks.get(agent)?.beforeSkill(skill, args)
        return verdict && !verdict.allow ? { detail: verdict.note } : null
      },
    })
    now = () => world.clock.now()
    const places = new Map<string, Position>([
      [C, position(0, 64, 0)],
      ['Bram', position(3, 64, 0)],
      ['Odo', position(0, 64, 3)],
    ])
    const speech = createSpeechBus({
      radii: { whisper: 4, talk: 14, shout: 40 },
      orderRadius: 6,
      clock: world.clock,
    })
    for (const name of places.keys()) {
      speech.register(name, { getPos: () => places.get(name), onHear: () => undefined })
    }
    const missions = createMissionBus({ speech, record, clock: world.clock, positions: (n) => places.get(n) })
    const pos = world.bodyFor('Odo').look().positions
    const goTo = (place: string) => step('go_to', { position: pos[place] })
    const scripts: Record<string, readonly Partial<WorkerMindReply>[]> = {
      Bram: [
        {
          answer: 'accept',
          steps: [step('explore', { target: 'iron_ore' }), step('branch_mine', { ore: 'iron', count: 6 })],
        },
        { reason: 'That tunnel is far too dark; give me work up here.' },
      ],
      Odo: [
        {
          answer: 'accept',
          steps: [
            goTo('forest'),
            step('collect_logs', { count: 16 }),
            goTo('camp'),
            step('craft', { item: 'crafting_table', count: 1 }),
            step('craft', { item: 'wooden_pickaxe', count: 1 }),
            step('mine_block', { block: 'stone', count: 20 }),
            step('craft', { item: 'stone_pickaxe', count: 1 }),
            step('craft', { item: 'furnace', count: 1 }),
            step('explore', { target: 'iron_ore' }),
            step('branch_mine', { ore: 'coal', count: 8 }),
            step('branch_mine', { ore: 'iron', count: 6 }),
            step('smelt', { item: 'iron_ingot', count: 6 }),
          ],
        },
      ],
    }
    const runs = PERSONAS.map((p) => {
      const body = world.bodyFor(p.name)
      const skills = simSkillPort(body)
      const mind = createWorkerMind({
        agent: p.name,
        persona: p,
        llm: scriptedLlm(scripts[p.name] ?? []),
        skills,
        missions,
        inventory: () => body.look().inventory,
        record,
        clock: world.clock,
        memory: memoryPort(world.clock, p.name),
      })
      return createAgentRuntime({
        agent: p.name,
        mind,
        skills,
        clock: world.clock,
        record,
        options: WORKER_RUNTIME_OPTIONS,
      }).run(stop.signal)
    })
    expect(missions.sendMission(C, 'Bram', missionFor('Bram', 'Mine 6 iron ore', 'raw_iron', 6)).ok).toBe(
      true,
    )
    expect(missions.sendMission(C, 'Odo', missionFor('Odo', 'Make 6 iron ingots', 'iron_ingot', 6)).ok).toBe(
      true,
    )
    await world.runUntilIdle()
    await Promise.all(runs)

    // The workers: Bram's persona refuses the dark tunnel and he escalates; Odo finishes on his own.
    const reports = missions.inbox(C).flatMap((d) => (d.type === 'report' ? [[d.from, d.report.status]] : []))
    expect(reports).toContainEqual(['Odo', 'done'])
    expect(reports).toContainEqual(['Bram', 'blocked'])
    expect(
      events.find((e) => e.kind === 'skill.end' && e['agent'] === 'Bram' && e['code'] === 'REFUSED'),
    ).toBeDefined()
    expect(world.bodyFor('Odo').look().inventory['iron_ingot'] ?? 0).toBeGreaterThanOrEqual(6)

    // E2: metrics come straight from this run log.
    const metrics = computeRunMetrics({ runId: 'team', dir: '.', result: null, events, badEventLines: 0 })
    expect(metrics.idleShare).not.toBeNull()
    expect(metrics.parallelism).toBeGreaterThan(0)

    // A6: what the commander could see and hear points at Bram's fear of the dark.
    const truth = PERSONAS.map((p) => ({ name: p.name, trait: p.trait, motive: p.motive }))
    const deduced = deductionAccuracy(events, { commander: C, skillsSeen: true }, truth)
    expect(deduced.workers.find((w) => w.name === 'Bram')).toMatchObject({ trait: true })
  })
})
