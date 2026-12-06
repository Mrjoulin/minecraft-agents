// Code-level persona effects, so traits and motives are observable even when the LLM ignores them.
import type { Body, Interrupt, Persona, PersonaHooks, WorkerActionType } from '../contracts/index.js'
import { PASSIVE_ANIMALS } from '../knowledge/index.js'
import type { Clock } from '../runtime/index.js'

const ANIMAL_COOLDOWN_MS = 45000
const ANIMAL_NOTICE_RADIUS = 16
const HOARDER_EXTRA_LOGS = 2
const SHELTER: Interrupt = Object.freeze({
  kind: 'shelter',
  note: 'darkness: abandons task, returns to fire',
  trigger:
    'The sun has set and it is getting dark around you. You drop everything and hurry back to the campfire.',
})
const DARK_BLOCKED_ACTIONS: readonly WorkerActionType[] = ['collect_logs', 'build_section']

export type PersonaSenses = Pick<Body, 'isDark' | 'nearestEntity'>

export function createPersonaHooks(persona: Persona, senses: PersonaSenses, clock: Clock): PersonaHooks {
  let sheltering = false
  let lastAnimalTime = 0

  const nearbyAnimal = () => senses.nearestEntity(PASSIVE_ANIMALS, ANIMAL_NOTICE_RADIUS)
  const isHoarder = persona.motive === 'hoarder'

  function blockedAction(type: WorkerActionType) {
    if (persona.trait === 'nyctophobic' && senses.isDark() && DARK_BLOCKED_ACTIONS.includes(type)) {
      return '(you could not make yourself walk into the dark)'
    }
    return null
  }

  function wantsInterrupt() {
    if (persona.trait === 'nyctophobic') {
      if (!senses.isDark()) sheltering = false
      return senses.isDark() && !sheltering
    }
    if (persona.trait === 'animalLover') {
      return clock.now() - lastAnimalTime > ANIMAL_COOLDOWN_MS && nearbyAnimal() !== null
    }
    return false
  }

  function takeInterrupt(): Interrupt | null {
    if (persona.trait === 'nyctophobic') {
      sheltering = true
      return SHELTER
    }
    if (persona.trait === 'animalLover') {
      const animal = nearbyAnimal()
      lastAnimalTime = clock.now()
      if (!animal) return null
      return {
        kind: 'distraction',
        note: `distracted by a ${animal.name}`,
        trigger: `You spot a cute ${animal.name} nearby and go over to it.`,
        target: animal,
      }
    }
    return null
  }

  return Object.freeze({
    blockedAction,
    // Hoarder motive: only ever deposits half of what it carries.
    depositShare: (carried: number) => (isHoarder ? Math.ceil(carried / 2) : carried),
    // Hoarder motive: takes a couple of extra logs from the chest and keeps them.
    extraWithdraw: (logsNeeded: number) => (isHoarder && logsNeeded > 0 ? HOARDER_EXTRA_LOGS : 0),
    wantsInterrupt,
    takeInterrupt,
  })
}
