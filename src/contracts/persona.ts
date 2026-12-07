import type { WorkerActionType } from './hut.js'
import type { EntityRef } from './body.js'

export const TRAIT_IDS = ['nyctophobic', 'animalLover', 'diligent'] as const
export const MOTIVE_IDS = ['bestArmor', 'mostDiamonds', 'hoarder'] as const

export type TraitId = (typeof TRAIT_IDS)[number]
export type MotiveId = (typeof MOTIVE_IDS)[number]

/** What an agent knows about itself. Only the Game Master and the agent see the hidden fields. */
export interface Persona {
  readonly name: string
  readonly publicBio: string
  readonly trait: TraitId
  readonly motive: MotiveId
  readonly traitLabel: string
  readonly motiveLabel: string
  readonly hiddenPrompt: string
  readonly forbiddenPhrases: readonly RegExp[]
}

/** Result of the non-disclosure guard: `text` is always safe to say. */
export interface GuardResult {
  readonly text: string
  readonly leaked: boolean
  readonly matched: readonly string[]
}

export type SpeechGuard = (text: string) => GuardResult

/** A persona behaviour that takes over the worker for a moment (fear of the dark, an animal). */
export type Interrupt =
  | { readonly kind: 'shelter'; readonly note: string; readonly trigger: string }
  | {
      readonly kind: 'distraction'
      readonly note: string
      readonly trigger: string
      readonly target: EntityRef
    }

/** Code-level persona effects, injected into a worker so its traits are observable. */
export interface PersonaHooks {
  /** A memory note when the persona refuses this action right now, otherwise null. */
  blockedAction(type: WorkerActionType): string | null
  /** How many of the carried logs the worker really deposits. */
  depositShare(carried: number): number
  /** Extra logs the worker quietly takes from the chest. */
  extraWithdraw(logsNeeded: number): number
  /** True when a persona behaviour wants to interrupt the current action. */
  wantsInterrupt(): boolean
  /** Starts the interrupting behaviour, or null when it no longer applies. */
  takeInterrupt(): Interrupt | null
}

/** What a hook may say about a skill that is about to start. */
export type HookVerdict = { readonly allow: true } | { readonly allow: false; readonly note: string }

/** Things a persona may refuse to go near. Skills ask by kind, never by trait name. */
export const AVOIDANCES = ['dark', 'caves', 'nether', 'killing_animals'] as const
export type Avoidance = (typeof AVOIDANCES)[number]

/** Choices a persona may lean towards when a skill has more than one way to do its job. */
export const PREFERENCES = ['shearing', 'own_armor'] as const
export type Preference = (typeof PREFERENCES)[number]

/**
 * Persona effects on skills, injected into a body. The body never learns which trait or motive is
 * behind them: it only asks questions and obeys the answers, so the refusals stay observable and the
 * hidden persona stays hidden. `null` in `BodyContext.hooks` means no persona.
 */
export interface SkillHooks {
  /**
   * Called by the executor before every skill, after its arguments are validated. A refusal becomes
   * a REFUSED result with `note` as its detail, and the skill does not run.
   */
  beforeSkill(skill: string, args: unknown): HookVerdict
  /** True when the worker will not go near this right now; skills consult it for mid-run choices. */
  avoids?(kind: Avoidance): boolean
  /** True when the worker would rather do it this way. */
  prefers?(option: Preference): boolean
  /** How many of `count` units of `item` the worker really hands over (0..count); the rest it keeps. */
  shareOf?(item: string, count: number): number
}
