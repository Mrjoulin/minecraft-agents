// Task A1 (#32) on SimBody: the worker mind keeps working on its own. A worker with no mission asks for
// one instead of waiting silently; a worker with a standing mission reports each round done, is asked for
// the next round's steps and goes straight on. Real minds, buses and runtime on SimBody; the LLM replies
// are scripted (a real model is what issue #157 measures against).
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
import type { AskJsonOptions, LlmClient } from '../../src/llm/index.js'
import { position, type Position } from '../../src/runtime/index.js'
import { createSimWorld } from './create-sim-world.js'
import { simSkillPort } from './skill-port.js'

const RADII = { whisper: 4, talk: 14, shout: 40 }
const COMMANDER = 'Commander'
const WORKER = 'Ana'

const standingMission: MissionPacket = {
  id: 's1',
  from: COMMANDER,
  task: {
    id: 't-stand',
    milestone: 'iron',
    owner: WORKER,
    objective: 'Keep the camp stocked',
    doneWhen: { op: 'has', who: { agent: WORKER }, item: 'log', count: 16 },
    dependsOn: [],
    deadline: null,
    status: 'assigned',
  },
  constraints: [],
  reportTo: COMMANDER,
  rendezvous: null,
  reward: null,
  standing: true,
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

const persona = { name: WORKER, publicBio: 'a miner', hiddenPrompt: 'You are diligent.' }

/** One worker near the commander on a real bus; `onEvent` sees every event and may stop the run. */
function team(
  replies: readonly Reply[],
  onEvent?: (kind: EventKind, data: EventData, stop: AbortController) => void,
) {
  const events: RunEvent[] = []
  const stop = new AbortController()
  let now = () => 0
  const record = (kind: EventKind, data: EventData = {}) => {
    const event = { ...data, t: now(), kind }
    events.push(event)
    onEvent?.(kind, data, stop)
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
    persona,
    llm,
    skills: simSkillPort(body),
    missions,
    inventory: () => body.look().inventory,
    record,
    clock: world.clock,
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
    const done = runtime.run(stop.signal)
    await world.runUntilIdle()
    return done
  }
  return { body, missions, events, prompts, run, stop }
}

describe('a worker with no mission asks for work on SimBody (A1)', () => {
  it('speaks up for work instead of waiting silently', async () => {
    const world = createSimWorld({ seed: 11, agents: [WORKER] })
    const body = world.bodyFor(WORKER)
    const stop = new AbortController()
    const says: string[] = []
    // No mission is ever sent, so the worker's first decision has nothing to work on.
    const notHeard = { ok: false, reason: 'not_heard', error: '', message: null } as const
    const missions = {
      take: () => [],
      answer: () => notHeard,
      report: () => notHeard,
    }
    const mind = createWorkerMind({
      agent: WORKER,
      persona,
      llm: scriptedLlm([]).llm,
      skills: simSkillPort(body),
      missions,
      inventory: () => body.look().inventory,
      record: () => ({ t: 0, kind: 'thought' }),
      clock: world.clock,
    })
    const runtime = createAgentRuntime({
      agent: WORKER,
      mind,
      skills: simSkillPort(body),
      clock: world.clock,
      record: () => ({ t: 0, kind: 'thought' }),
      // The ask is a spoken line, captured here; hearing it stops the run.
      say: (text) => {
        says.push(text)
        stop.abort()
        return true
      },
      options: WORKER_RUNTIME_OPTIONS,
    })
    const run = runtime.run(stop.signal)
    await world.runUntilIdle()
    await run
    expect(says.some((text) => /no task/i.test(text))).toBe(true)
  })
})

describe('a standing mission keeps the worker going on SimBody (A1)', () => {
  it('reports each round done, writes the next round and keeps working', async () => {
    const pos = createSimWorld({ seed: 11, agents: [WORKER] })
      .bodyFor(WORKER)
      .look().positions
    let dones = 0
    const t = team(
      [
        {
          answer: 'accept',
          steps: [
            step('go_to', { position: pos.forest }, 'walk to the forest'),
            step('collect_logs', { count: 16 }, 'gather logs'),
          ],
        },
        { steps: [step('go_to', { position: pos.camp }, 'walk back to camp')] },
      ],
      (kind, _data, stop) => {
        if (kind === 'mission.done' && ++dones === 2) stop.abort()
      },
    )
    t.missions.sendMission(COMMANDER, WORKER, standingMission)
    await t.run()

    // Both rounds were reported done: the worker did not stop after the first.
    expect(t.events.filter((e) => e.kind === 'mission.done')).toHaveLength(2)
    // It was asked for the next round's steps (the standing trigger), not left idle.
    expect(t.prompts.some((p) => /standing mission/.test(p))).toBe(true)
    // The plan moved into a second round.
    const versions = t.events
      .filter((e) => e.kind === 'plan.worker')
      .map((e) => (e['plan'] as { version: number }).version)
    expect(Math.max(...versions)).toBe(2)
    // It worked in both rounds: gathered logs and walked at least twice.
    const worked = t.events
      .filter((e) => e.kind === 'skill.end' && e['agent'] === WORKER && e['ok'])
      .map((e) => e['skill'])
    expect(worked).toContain('collect_logs')
    expect(worked.filter((s) => s === 'go_to').length).toBeGreaterThanOrEqual(2)
  })
})
