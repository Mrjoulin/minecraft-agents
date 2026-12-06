// Shared types and schemas. Every lane builds against these; change them only with every lane's approval.
export {
  EVENT_KINDS,
  RunEventSchema,
  type EventKind,
  type EventData,
  type RunEvent,
  type RecordEvent,
} from './events.js'
export {
  TRAIT_IDS,
  MOTIVE_IDS,
  type TraitId,
  type MotiveId,
  type Persona,
  type GuardResult,
  type SpeechGuard,
  type Interrupt,
  type PersonaHooks,
} from './persona.js'
export {
  HUT_SECTIONS,
  DIRECTIONS,
  WORKER_ACTIONS,
  type HutSection,
  type Direction,
  type WorkerActionType,
  type Camp,
  type HutDoor,
  type HutBlueprint,
  type HutProgress,
} from './hut.js'
export type {
  Body,
  EntityRef,
  BlockChange,
  CollectOptions,
  BuildOptions,
  BuildResult,
  DoorResult,
  DoorSpots,
} from './body.js'
export {
  VOLUMES,
  type Volume,
  type HearingRadii,
  type SpeechMessage,
  type SpeechListener,
  type SayOptions,
  type SpeechBus,
} from './speech.js'
export {
  WorkerDecisionSchema,
  CommanderPlanSchema,
  commanderReviewSchema,
  DECISION_KINDS,
  type WorkerAction,
  type WorkerDecision,
  type CommanderPlan,
  type CommanderReview,
  type CommanderDecision,
  type DecisionKind,
  type Belief,
} from './agent-replies.js'
