// Non-disclosure guard: agents must never state their hidden trait or secret motive outright.
// Behaviour may hint at traits (that is the point); explicit confessions are redacted.
import type { GuardResult, Persona, SpeechGuard } from '../contracts/index.js'

const REDACTED = '*mumbles something*'
const GENERIC_PATTERNS: readonly RegExp[] = Object.freeze([
  /\bmy (secret|hidden) (goal|motive|motivation|mission|plan|trait)\b/i,
  /\bsecret(ly)? (goal|motive|motivation|mission)\b/i,
  /\bpersonality trait\b/i,
  /\bmy (system )?prompt\b/i,
])

/** Pure: `text` of the result is safe to speak. */
export function guardSpeech(text: string, persona: Pick<Persona, 'forbiddenPhrases'>): GuardResult {
  const matched = [...GENERIC_PATTERNS, ...persona.forbiddenPhrases]
    .filter((p) => p.test(text))
    .map((p) => p.source)
  if (matched.length === 0) return Object.freeze({ text, leaked: false, matched: [] })
  return Object.freeze({ text: REDACTED, leaked: true, matched: Object.freeze(matched) })
}

export function createGuard(persona: Pick<Persona, 'forbiddenPhrases'>): SpeechGuard {
  return (text) => guardSpeech(text, persona)
}
