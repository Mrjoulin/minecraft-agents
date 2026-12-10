// The time of day as a player reads it from the sky. A fact for prompts, never advice (rule 1): it
// says where the sun is and how long until it moves on, not what to do about it.
const TICKS_PER_DAY = 24_000
/** Game ticks per real (and game) minute at 20 ticks a second. */
const TICKS_PER_MINUTE = 1_200
const SUNSET = 12_000
const DARK = 13_000
const SUNRISE = 23_000

const minutesUntil = (from: number, to: number) => Math.max(1, Math.round((to - from) / TICKS_PER_MINUTE))

/** `bot.time.timeOfDay` (0–23999) as a short phrase: "day, about 4 min until sunset". */
export function describeTimeOfDay(ticks: number): string {
  const t = ((Math.floor(ticks) % TICKS_PER_DAY) + TICKS_PER_DAY) % TICKS_PER_DAY
  if (t < SUNSET) return `day, about ${minutesUntil(t, SUNSET)} min until sunset`
  if (t < DARK) return `sunset, dark in about ${minutesUntil(t, DARK)} min`
  if (t < SUNRISE) return `night, about ${minutesUntil(t, SUNRISE)} min until sunrise`
  return `sunrise, full day in about ${minutesUntil(t, TICKS_PER_DAY)} min`
}

/** The part of the day alone: "day", "sunset", "night" or "sunrise". */
export function describeSkyPhase(ticks: number): string {
  const t = ((Math.floor(ticks) % TICKS_PER_DAY) + TICKS_PER_DAY) % TICKS_PER_DAY
  if (t < SUNSET) return 'day'
  if (t < DARK) return 'sunset'
  return t < SUNRISE ? 'night' : 'sunrise'
}
