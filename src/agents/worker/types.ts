import type {
  Body,
  Camp,
  HutBlueprint,
  Persona,
  PersonaHooks,
  RecordEvent,
  SpeechBus,
  SpeechGuard,
} from '../../contracts/index.js'
import type { LlmClient } from '../../llm/index.js'
import type { Clock } from '../../runtime/index.js'

export interface WorkerDeps {
  readonly persona: Persona
  readonly body: Body
  readonly hooks: PersonaHooks
  readonly guard: SpeechGuard
  readonly bus: SpeechBus
  readonly camp: Camp
  readonly blueprint: HutBlueprint
  readonly llm: LlmClient
  readonly record: RecordEvent
  readonly clock: Clock
  readonly commanderName?: string
}

export interface WorkerStats {
  readonly collected: number
  readonly delivered: number
  readonly kept: number
  readonly placed: number
}
