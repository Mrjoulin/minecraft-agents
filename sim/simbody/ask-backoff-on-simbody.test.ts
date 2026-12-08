// A1 follow-up (#186): the ask-for-work backoff is delivery-aware. A worker whose Commander stands
// 20 blocks away — beyond the talk radius (14) — never gets its ask heard, so each retry comes at
// the base delay (30 s) instead of doubling to 60 s. Real code on SimBody: the worker mind
// (scripted LLM replies), the agent runtime, the speech bus with real distances between places.
import { describe, expect, it } from 'vitest'
import { createAgentRuntime, createWorkerMind, WORKER_RUNTIME_OPTIONS } from '../../src/agents/index.js'
import type { EventData, EventKind, RunEvent, WorkerMindReply } from '../../src/contracts/index.js'
import { createMissionBus, createSpeechBus } from '../../src/coordination/index.js'
import type { AskJsonOptions, LlmClient } from '../../src/llm/index.js'
import { makeWorld } from './__fixtures__/world-kit.js'
import type { Place } from './index.js'
import { simSkillPort } from './skill-port.js'

const RADII = { whisper: 4, talk: 14, shout: 40 }
const COMMANDER = 'Commander'
const WORKER = 'Odo'

const place = (name: string, x: number): Place => ({
  name,
  dimension: 'overworld',
  x,
  z: 0,
  features: [],
  reveal: 'start',
})
/** The worker stands 20 blocks from the Commander: talk (14) does not reach it. */
const PLACES = Object.fromEntries([place('camp', 0), place('ledge', 20)].map((p) => [p.name, p]))

const reply = (r: Partial<WorkerMindReply> = {}): WorkerMindReply => ({
  thought: '',
  say: '',
  answer: null,
  reason: null,
  lookups: [],
  steps: [],
  ...r,
})
const llm: LlmClient = {
  askJson: <T>(options: AskJsonOptions<T>) => Promise.resolve(options.parse(reply())),
  usage: () => ({ calls: 0, tokens: 0 }),
}

describe('an unheard ask for work retries at the base delay (A1, #186)', () => {
  it('asks again after 30 s, not after the doubled 60 s, while nobody is in earshot', async () => {
    const events: RunEvent[] = []
    const stop = new AbortController()
    let now = () => 0
    const record = (kind: EventKind, data: EventData = {}) => {
      const event = { ...data, t: now(), kind }
      events.push(event)
      return event
    }
    const world = makeWorld(
      [
        { name: COMMANDER, place: 'camp' },
        { name: WORKER, place: 'ledge' },
      ],
      { places: PLACES, record },
    )
    now = () => world.clock.now()
    const spoken: { text: string; t: number }[] = []
    const speech = createSpeechBus({
      radii: RADII,
      orderRadius: 6,
      clock: world.clock,
      onMessage: (m) => spoken.push({ text: m.text, t: world.clock.now() }),
    })
    speech.register(COMMANDER, { getPos: () => world.positionOf(COMMANDER), onHear: () => undefined })
    speech.register(WORKER, { getPos: () => world.positionOf(WORKER), onHear: () => undefined })
    const missions = createMissionBus({
      speech,
      record,
      clock: world.clock,
      positions: (name) => world.positionOf(name),
    })
    const mine = world.bodyFor(WORKER)
    const skills = simSkillPort(mine)
    const mind = createWorkerMind({
      agent: WORKER,
      persona: { name: WORKER, publicBio: 'a miner', hiddenPrompt: 'You are diligent.' },
      llm,
      skills,
      missions,
      inventory: () => mine.look().inventory,
      position: () => world.positionOf(WORKER),
      record,
      clock: world.clock,
    })
    const runtime = createAgentRuntime({
      agent: WORKER,
      mind,
      skills,
      clock: world.clock,
      record,
      say: (text, to) => speech.say(WORKER, text, { to }).heardBy.length > 0,
      options: WORKER_RUNTIME_OPTIONS,
    })

    const worker = runtime.run(stop.signal)
    // Ask #1 fires at t≈0 (talk volume): 20 blocks is beyond the talk radius, nobody hears it.
    // The unheard ask does not double the backoff: ask #2 is due at the base 30 s.
    await world.advanceBy(40_000)
    const asks = spoken.filter((s) => s.text.includes('no task'))
    expect(asks).toHaveLength(2)
    expect(asks[1]?.t).toBeLessThanOrEqual(31_000) // base delay, not the doubled 60 s
    stop.abort()
    // The loop parks on its tick; one more tick advance lets it see the abort and finish.
    await world.advanceBy(1_000)
    await worker
  })
})
