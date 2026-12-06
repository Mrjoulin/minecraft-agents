import type { Position } from '../runtime/index.js'

export const VOLUMES = ['whisper', 'talk', 'shout'] as const
export type Volume = (typeof VOLUMES)[number]

export type HearingRadii = Readonly<Record<Volume, number>>

/** One utterance and who was close enough to hear it. Never mutated after creation. */
export interface SpeechMessage {
  readonly speaker: string
  readonly text: string
  readonly volume: Volume
  readonly to: string | null
  readonly heardBy: readonly string[]
  readonly at: number
}

export interface SpeechListener {
  getPos(): Position | null | undefined
  onHear(message: SpeechMessage): void
}

export interface SayOptions {
  readonly volume?: Volume
  readonly to?: string | null
}

export interface SpeechBus {
  register(name: string, listener: SpeechListener): void
  say(speaker: string, text: string, options?: SayOptions): SpeechMessage
  /** True when `a` stands close enough to `b` to give an order in person. */
  canOrder(a: string, b: string): boolean
}
