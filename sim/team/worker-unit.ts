// One worker of a team run: its body (with its persona's skill hooks), its own memory, a worker mind (A3)
// in the agent runtime (A1), and a `say` that passes the non-disclosure guard before the speech bus.
import {
  createAgentRuntime,
  createAutonomousWorkerMind,
  createWorkerMind,
  wakeOnCall,
  wakeOnMeet,
  wakeOnSpeech,
  WORKER_RUNTIME_OPTIONS,
  type AgentRuntime,
  type MemoryPort,
  type WorkerMind,
} from '../../src/agents/index.js'
import { skillPortOf, type BotBody } from '../../src/body/index.js'
import type { Persona, RecordEvent, SpeechBus, SpeechMessage, Volume } from '../../src/contracts/index.js'
import type { MissionBus } from '../../src/coordination/index.js'
import { createFacts, createMaterials, createSkyReader } from '../../src/knowledge/index.js'
import type { LlmClient } from '../../src/llm/index.js'
import { createMemoryStore, IN_MEMORY, type MemoryStore } from '../../src/memory/index.js'
import { createGuard } from '../../src/personas/index.js'
import type { Clock } from '../../src/runtime/index.js'
import type { TeamMode } from '../variants.js'
import { createWorkerSenses } from './worker-senses.js'

const NO_PERSONA = { publicBio: 'a worker on the team', hiddenPrompt: 'You have no hidden personality.' }

export interface WorkerUnit {
  readonly name: string
  readonly runtime: AgentRuntime
  readonly memory: MemoryStore
  /** For the speech bus: what this worker heard goes into its social memory. */
  hear(message: SpeechMessage): void
  /** Stops listening for calls and closes the worker's memory. */
  close(): void
}

export interface WorkerUnitDeps {
  readonly name: string
  readonly persona: Persona | null
  readonly handle: BotBody
  readonly llm: LlmClient
  readonly speech: SpeechBus
  readonly missions: MissionBus
  readonly record: RecordEvent
  readonly clock: Clock
  readonly mcVersion: string
  /** The fact tool answers inventory-and-world questions; the E4 `factTools: false` variant removes it. */
  readonly factTools: boolean
  /** Which worker mind runs (A7): the classic task planner or the autonomous one. */
  readonly teamMode: TeamMode
  /** The team goal, as the scenario states it (autonomous workers are told it). */
  readonly goal: string
}

function memoryPortOf(store: MemoryStore): MemoryPort {
  return {
    lines: () =>
      store
        .snapshot()
        .text.split('\n')
        .filter((line) => line.trim() !== ''),
    note: (kind, summary, code) => {
      store.episodes.append({ kind, summary, code: code ?? null })
    },
  }
}

function inventoryOf(handle: BotBody): Readonly<Record<string, number>> {
  const totals: Record<string, number> = {}
  for (const item of handle.bot.inventory.items()) totals[item.name] = (totals[item.name] ?? 0) + item.count
  return totals
}

interface MindParts {
  readonly skills: ReturnType<typeof skillPortOf>
  readonly memory: MemoryStore
}

/** The worker's mind: the classic mission planner, or the autonomous one that acts one step at a time. */
function createMind(deps: WorkerUnitDeps, { skills, memory }: MindParts): WorkerMind {
  const { name, persona, handle } = deps
  const common = {
    agent: name,
    persona: persona ?? { name, ...NO_PERSONA },
    llm: deps.llm,
    skills,
    missions: deps.missions,
    inventory: () => inventoryOf(handle),
    record: deps.record,
    clock: deps.clock,
    memory: memoryPortOf(memory),
    tools: deps.factTools ? [createMaterials(createFacts(deps.mcVersion)).tool] : [],
  }
  if (deps.teamMode === 'autonomous') {
    return createAutonomousWorkerMind({
      ...common,
      goal: deps.goal,
      senses: createWorkerSenses(handle),
      timeOfDay: createSkyReader(deps.clock, () => handle.body.timeOfDay()),
    })
  }
  return createWorkerMind({
    ...common,
    timeSeen: createSkyReader(deps.clock, () => handle.body.timeOfDay()),
    position: () => handle.body.position(),
  })
}

export function createWorkerUnit(deps: WorkerUnitDeps): WorkerUnit {
  const { name, persona, handle, record, clock } = deps
  const memory = createMemoryStore({ file: IN_MEMORY, clock, agent: name })
  const guard = persona ? createGuard(persona) : null
  const say = (text: string, to: string | null, volume?: Volume) => {
    const checked = guard?.(text)
    if (checked?.leaked) record('guard', { agent: name, matched: checked.matched })
    const message = deps.speech.say(name, checked?.text ?? text, { to, volume })
    // The runtime records delivery so the mind can tell an unheard ask from a heard one (#188).
    return message.heardBy.length > 0
  }
  const skills = skillPortOf(handle)
  const mind = createMind(deps, { skills, memory })
  const runtime = createAgentRuntime({
    agent: name,
    mind,
    skills,
    clock,
    record,
    say,
    options: WORKER_RUNTIME_OPTIONS,
  })
  // A call from someone who cannot give an order from where it stands interrupts a long walk.
  const stopListening = (deps.teamMode === 'autonomous' ? wakeOnCall : wakeOnMeet)(
    deps.missions,
    name,
    runtime,
  )
  const close = () => {
    stopListening()
    memory.close()
  }
  // Words addressed to the worker are information it may act on, even from beyond order range.
  const listen = wakeOnSpeech(name, mind, runtime)
  const hear = (message: SpeechMessage) => {
    if (message.speaker !== name)
      memory.social.log({ agent: message.speaker, kind: 'heard', text: message.text })
    listen(message)
  }
  return Object.freeze({ name, runtime, memory, hear, close })
}
