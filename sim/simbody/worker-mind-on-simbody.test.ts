// Task A3 "done when": a worker completes an iron-age mission with no commander follow-up. Measured here on
// SimBody with a scripted LLM (the replies a model would give); live runs need a live model.
import { describe, expect, it } from 'vitest'
import { createAgentRuntime, createWorkerMind, WORKER_RUNTIME_OPTIONS } from '../../src/agents/index.js'
import type {
  EventData,
  EventKind,
  MissionPacket,
  RunEvent,
  WorkerMindReply,
} from '../../src/contracts/index.js'
import { createMissionBus, createSpeechBus } from '../../src/coordination/index.js'
import { createFacts, createMaterials } from '../../src/knowledge/index.js'
import type { AskJsonOptions, LlmClient } from '../../src/llm/index.js'
import { position, type Position } from '../../src/runtime/index.js'
import { createSimWorld } from './create-sim-world.js'
import { simSkillPort } from './skill-port.js'

const RADII = { whisper: 4, talk: 14, shout: 40 }
const COMMANDER = 'Commander'
const WORKER = 'Ana'

const mission: MissionPacket = {
  id: 'm1',
  from: COMMANDER,
  task: {
    id: 't-iron',
    milestone: 'iron',
    owner: WORKER,
    objective: 'Make 6 iron ingots',
    doneWhen: { op: 'has', who: { agent: WORKER }, item: 'iron_ingot', count: 6 },
    dependsOn: [],
    deadline: null,
    status: 'assigned',
  },
  constraints: [],
  reportTo: COMMANDER,
  rendezvous: null,
  reward: null,
  standing: false,
}

type Reply = Partial<WorkerMindReply>
const reply = (r: Reply): WorkerMindReply => ({
  thought: '',
  say: '',
  answer: null,
  reason: null,
  lookups: [],
  steps: [],
  ...r,
})
const step = (skill: string, args: Record<string, unknown>, what = skill) => ({ do: what, skill, args })

/** An LLM client that returns the scripted replies in order and remembers every prompt. */
function scriptedLlm(replies: readonly Reply[]) {
  const prompts: string[] = []
  let next = 0
  const llm: LlmClient = {
    askJson: <T>(options: AskJsonOptions<T>) => {
      prompts.push(options.user)
      const r = replies[next++] ?? {}
      return Promise.resolve(options.parse(reply(r)))
    },
    usage: () => ({ calls: next, tokens: 0 }),
  }
  return { llm, prompts }
}

/** Events that end a test run: a final report reaches the commander, or the worker refuses. */
function ends(kind: EventKind, data: EventData): boolean {
  const report = data['report'] as { status?: string } | undefined
  const response = data['response'] as { answer?: string } | undefined
  if (kind === 'mission.done') return true
  if (kind === 'mission.reported' && report?.status === 'blocked') return true
  return kind === 'mission.answered' && response?.answer !== 'accept'
}

function team(replies: readonly Reply[]) {
  const events: RunEvent[] = []
  const abort = new AbortController()
  let now = () => 0
  const record = (kind: EventKind, data: EventData = {}) => {
    const event = { ...data, t: now(), kind }
    events.push(event)
    if (ends(kind, data)) abort.abort()
    return event
  }
  const world = createSimWorld({ seed: 11, agents: [WORKER], record })
  now = () => world.clock.now()
  const speech = createSpeechBus({ radii: RADII, orderRadius: 6, clock: world.clock })
  const places = new Map<string, Position>([
    [COMMANDER, position(0, 64, 0)],
    [WORKER, position(3, 64, 0)],
  ])
  for (const name of places.keys()) {
    speech.register(name, { getPos: () => places.get(name), onHear: () => undefined })
  }
  const missions = createMissionBus({ speech, record, clock: world.clock, positions: (n) => places.get(n) })
  const body = world.bodyFor(WORKER)
  const { llm, prompts } = scriptedLlm(replies)
  const mind = createWorkerMind({
    agent: WORKER,
    persona: { name: WORKER, publicBio: 'a miner', hiddenPrompt: 'You are diligent.' },
    llm,
    skills: simSkillPort(body),
    missions,
    inventory: () => body.look().inventory,
    record,
    clock: world.clock,
    tools: [createMaterials(createFacts('1.21.4')).tool],
  })
  const runtime = createAgentRuntime({
    agent: WORKER,
    mind,
    skills: simSkillPort(body),
    clock: world.clock,
    record,
    options: WORKER_RUNTIME_OPTIONS,
  })
  const run = async () => {
    const done = runtime.run(abort.signal)
    await world.runUntilIdle()
    return done
  }
  return { body, missions, events, prompts, run }
}

describe('worker mind 2.0 on SimBody', () => {
  it('plans, fails a step, re-plans and reports the mission done with no follow-up', async () => {
    const pos = createSimWorld({ seed: 11, agents: [WORKER] })
      .bodyFor(WORKER)
      .look().positions
    const goTo = (place: string) => step('go_to', { position: pos[place] }, `walk to ${place}`)
    const t = team([
      {
        answer: 'accept',
        say: 'On it.',
        steps: [
          goTo('forest'),
          step('collect_logs', { count: 16 }),
          goTo('camp'),
          step('craft', { item: 'crafting_table', count: 1 }),
          step('craft', { item: 'wooden_pickaxe', count: 1 }),
          step('explore', { target: 'iron_ore' }),
          step('branch_mine', { ore: 'iron', count: 6 }),
        ],
      },
      {
        steps: [
          step('mine_block', { block: 'stone', count: 20 }),
          step('craft', { item: 'stone_pickaxe', count: 1 }),
          step('branch_mine', { ore: 'iron', count: 6 }),
          step('branch_mine', { ore: 'coal', count: 8 }),
          step('craft', { item: 'furnace', count: 1 }),
          step('smelt', { item: 'iron_ingot', count: 6 }),
        ],
      },
    ])
    const sent = t.missions.sendMission(COMMANDER, WORKER, mission)
    expect(sent.ok).toBe(true)
    await t.run()

    expect(t.body.look().inventory['iron_ingot'] ?? 0).toBeGreaterThanOrEqual(6)
    const inbox = t.missions.inbox(COMMANDER)
    expect(inbox.find((d) => d.type === 'answer')).toMatchObject({ response: { answer: 'accept' } })
    const reports = inbox.flatMap((d) => (d.type === 'report' ? [d.report] : []))
    expect(reports.at(-1)).toMatchObject({ task: 't-iron', status: 'done' })
    const plans = t.events
      .filter((e) => e.kind === 'plan.worker')
      .map((e) => (e['plan'] as { version: number }).version)
    expect(Math.max(...plans)).toBe(2)
    expect(t.events.find((e) => e.kind === 'plan.revision')).toMatchObject({
      agent: WORKER,
      document: 'worker',
    })
    expect(t.prompts[1]).toMatch(/A step failed/)
    expect(t.prompts.join('\n')).not.toMatch(/M[0-8]\b/)
  })

  it('refuses a mission in person with its reason', async () => {
    const t = team([{ answer: 'refuse', reason: 'Not underground, not today.' }])
    t.missions.sendMission(COMMANDER, WORKER, mission)
    await t.run()
    expect(t.missions.inbox(COMMANDER).find((d) => d.type === 'answer')).toMatchObject({
      response: { answer: 'refuse', reason: 'Not underground, not today.' },
    })
    expect(t.events.some((e) => e.kind === 'skill.start')).toBe(false)
  })

  it('answers lookups before planning and escalates as blocked when re-planning runs out', async () => {
    const t = team([
      {
        answer: 'accept',
        lookups: [{ tool: 'materials', args: { item: 'iron_pickaxe', n: 1, inventory: {} } }],
      },
      { steps: [step('branch_mine', { ore: 'iron', count: 6 })] },
      { steps: [step('branch_mine', { ore: 'iron', count: 6 })] },
      { steps: [step('branch_mine', { ore: 'iron', count: 6 })] },
      { steps: [step('branch_mine', { ore: 'iron', count: 6 })] },
    ])
    t.missions.sendMission(COMMANDER, WORKER, mission)
    await t.run()
    expect(t.prompts[1]).toMatch(/materials\(.*iron_pickaxe/)
    const last = t.missions
      .inbox(COMMANDER)
      .flatMap((d) => (d.type === 'report' ? [d.report] : []))
      .at(-1)
    expect(last).toMatchObject({ status: 'blocked' })
    expect(last?.needs.length).toBeGreaterThan(0)
  })
})
