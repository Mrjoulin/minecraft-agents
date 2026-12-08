// Issue #127: a worker's steps are checked against the body's skills when the plan is submitted, and a
// rejected plan goes back to the LLM (through the client's real retry loop) before anything runs.
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type {
  MissionPacket,
  PlaceInfo,
  RunEvent,
  SkillCheck,
  SkillPort,
  WorkerMindReply,
} from '../../../contracts/index.js'
import type { Delivery } from '../../../coordination/index.js'
import { createLlmClient, type CompletionRequest, type LlmSettings } from '../../../llm/index.js'
import { describeIssues } from '../../../runtime/index.js'
import type { AgentView } from '../../runtime/index.js'
import { createWorkerMind } from './worker-mind.js'
import type { MissionPort } from './types.js'

const SEEN: readonly PlaceInfo[] = [
  { name: 'camp', kind: 'marked', x: 0, y: 64, z: 0, dimension: 'overworld' },
  { name: 'village', kind: 'marked', x: 90, y: 70, z: -40, dimension: 'overworld' },
  { name: 'chest-1', kind: 'chest', x: 4, y: 64, z: 2, dimension: 'overworld' },
]
const PLACES = SEEN.map((p) => p.name)
const Mine = z.strictObject({ pattern: z.union([z.instanceof(RegExp), z.string().regex(/^[a-z0-9_]+$/)]) })

/** Skills that check like the body does: schema errors through describeIssues, places against a table. */
const skills: SkillPort = {
  list: () => [
    { name: 'mine', description: 'mine blocks', args: {} },
    { name: 'return_to', description: 'go to a place', args: {} },
  ],
  has: (name) => name === 'mine' || name === 'return_to',
  run: () => Promise.reject(new Error('the mind only decides; it does not run skills in this test')),
  estimate: () => null,
  places: () => SEEN,
  check(name, args): SkillCheck {
    if (name === 'mine') {
      const parsed = Mine.safeParse(args)
      return parsed.success
        ? { ok: true }
        : { ok: false, problem: `invalid arguments for mine:\n${describeIssues(parsed.error, args)}` }
    }
    const place = (args as { place?: string }).place
    if (name === 'return_to' && place !== undefined && !PLACES.includes(place)) {
      return {
        ok: false,
        problem: `place "${place}" is not a known place (known places: ${PLACES.join(', ')}); use one of them or give x, y, z`,
      }
    }
    return name === 'return_to' ? { ok: true } : { ok: false, problem: `no skill called "${name}"` }
  },
}

const packet: MissionPacket = {
  id: 'm1',
  from: 'Commander',
  task: {
    id: 't2',
    milestone: 'm2',
    owner: 'Lina',
    objective: 'Bring 6 blaze rods to the portal',
    doneWhen: { op: 'has', who: { agent: 'Lina' }, item: 'blaze_rod', count: 6 },
    dependsOn: [],
    deadline: null,
    status: 'assigned',
  },
  constraints: [],
  reportTo: 'Commander',
  rendezvous: null,
  reward: null,
  standing: false,
}

const view: AgentView = {
  agent: 'Lina',
  now: 0,
  running: null,
  queued: [],
  last: null,
  failStreak: {},
  alert: null,
  lastSaid: null,
}

const settings: LlmSettings = {
  mode: 'stub',
  baseUrl: 'http://llm.test/v1',
  model: 'm',
  agentModels: {},
  timeoutMs: 1000,
  apiKey: null,
  cassette: '/nonexistent/tape.jsonl',
  maxCalls: null,
  maxTokens: null,
  ratePerMinute: 1000,
  concurrency: 1,
  stubLatencyMs: 0,
  modelSmall: null,
  modelStrong: null,
}

const step = (skill: string, args: Record<string, unknown>, what: string) => ({ do: what, skill, args })
const reply = (r: Partial<WorkerMindReply>) => ({ answer: 'accept', say: '', ...r })

/** A worker mind whose LLM (the real client in stub mode, so with its retries) answers from a script. */
function workerWith(script: readonly unknown[]) {
  const prompts: string[] = []
  const queue = [...script]
  const stub = (request: CompletionRequest): unknown => {
    prompts.push(request.user)
    return queue.shift() ?? script.at(-1)
  }
  const events: RunEvent[] = []
  const record = (kind: RunEvent['kind'], data = {}) => {
    const event = { ...data, t: 0, kind }
    events.push(event)
    return event
  }
  const clock = { now: () => 0, sleep: () => Promise.resolve() }
  const llm = createLlmClient({ settings, record, clock, stub })
  const delivery: Delivery = { type: 'mission', from: 'Commander', packet, meta: { at: 0, via: null } }
  const inbox = [delivery]
  const answer = vi.fn<MissionPort['answer']>(() => ({
    ok: false,
    reason: 'not_heard',
    error: '',
    message: null,
  }))
  const missions: MissionPort = {
    take: () => inbox.splice(0),
    answer,
    report: vi.fn<MissionPort['report']>(() => ({
      ok: false,
      reason: 'not_heard',
      error: '',
      message: null,
    })),
  }
  const mind = createWorkerMind({
    agent: 'Lina',
    persona: { name: 'Lina', publicBio: 'a scout', hiddenPrompt: 'You are careful.' },
    llm,
    skills,
    missions,
    inventory: () => ({}),
    record,
    clock,
  })
  return { mind, prompts, answer, events }
}

const signal = new AbortController().signal

describe('worker plan validation (issue #127)', () => {
  it('rejects a plan with an unknown place and an invalid pattern, then accepts the corrected retry', async () => {
    const bad = reply({
      steps: [
        step('return_to', { place: 'base' }, 'go to base'),
        step('mine', { pattern: ['blaze_rod'] }, 'mine'),
      ],
    })
    const good = reply({
      steps: [
        step('return_to', { place: 'camp' }, 'go to camp'),
        step('mine', { pattern: 'blaze_rod' }, 'mine'),
      ],
    })
    const { mind, prompts, answer } = workerWith([bad, good])

    const decision = await mind.decide(view, signal)

    expect(prompts).toHaveLength(2)
    const feedback = prompts[1] ?? ''
    expect(feedback).toContain('Your last reply was rejected')
    expect(feedback).toContain('step 1 ("go to base", skill return_to): place "base" is not a known place')
    expect(feedback).toContain('known places: camp, village, chest-1')
    expect(feedback).toContain('step 2 ("mine", skill mine): invalid arguments for mine:')
    expect(feedback).toContain('pattern: got ["blaze_rod"]')
    expect(answer).toHaveBeenCalledWith('Lina', 'Commander', {
      mission: 'm1',
      answer: 'accept',
      reason: null,
    })
    expect(decision).toMatchObject({ kind: 'act', skill: 'return_to', args: { place: 'camp' } })
  })

  it('declines the mission with the problems when the plan stays invalid after the retries', async () => {
    const bad = reply({ steps: [step('return_to', { place: 'base' }, 'go to base')] })
    const { mind, prompts, answer } = workerWith([bad])

    const decision = await mind.decide(view, signal)

    expect(prompts).toHaveLength(3)
    expect(answer).toHaveBeenCalledTimes(1)
    const response = answer.mock.calls[0]?.[2]
    expect(response?.answer).toBe('refuse')
    expect(response?.reason).toContain('I could not make a valid plan')
    expect(response?.reason).toContain('place "base" is not a known place')
    // With no mission left the worker asks for work (A1) instead of waiting silently.
    expect(decision).toMatchObject({ kind: 'say', to: null })
  })

  it('does not check the steps of a refusal, which are never run', async () => {
    const refusal = reply({ answer: 'refuse', reason: 'too dangerous', steps: [step('fly', {}, 'fly')] })
    const { mind, prompts, answer } = workerWith([refusal])

    await mind.decide(view, signal)

    expect(prompts).toHaveLength(1)
    expect(answer).toHaveBeenCalledWith('Lina', 'Commander', {
      mission: 'm1',
      answer: 'refuse',
      reason: 'too dangerous',
    })
  })

  it('lists the places the body knows in the prompt and accepts a step naming a chest it saw', async () => {
    const plan = reply({ steps: [step('return_to', { place: 'chest-1' }, 'go to the chest I saw')] })
    const { mind, prompts, answer } = workerWith([plan])

    const decision = await mind.decide(view, signal)

    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain('- chest-1: chest at 4 64 2 (overworld)')
    expect(prompts[0]).toContain('- camp: marked at 0 64 0 (overworld)')
    expect(answer).toHaveBeenCalledWith('Lina', 'Commander', {
      mission: 'm1',
      answer: 'accept',
      reason: null,
    })
    expect(decision).toMatchObject({ kind: 'act', skill: 'return_to', args: { place: 'chest-1' } })
  })
})
