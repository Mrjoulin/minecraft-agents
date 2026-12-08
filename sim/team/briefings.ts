// Route knowledge for the commander-briefing axis (E4-int #172): the lines the commander is handed
// as given facts, next to the oracle truth and its own evidence. The baseline variant is told none of
// this (experiment rule 1): the route enters a run only when the variant names it, and whether the
// team follows it is measured, never forced.
import type { TeamSetupOverrides } from '../variants.js'

const SPEEDRUN_ROUTE: readonly string[] = Object.freeze([
  'Route briefing (you may follow it or ignore it; the goal stands either way):',
  '1. Wood first: everyone chops ~16 logs; then a crafting table and wooden picks.',
  '2. Stone: stone picks and a furnace; one worker keeps cooking food the whole time.',
  '3. Iron: ~3 iron ore -> ingots -> a bucket; one worker mines while the others build.',
  '4. Portal: find a lava pool and cast the portal with the bucket and water (no diamonds needed).',
  '5. Nether: one worker gets blaze rods (fortress), one gets gold (bastion) and barters with piglins for ender pearls.',
  '6. Back through the portal: eyes of ender, stronghold, then the dragon.',
])

/** The briefing lines a commander-briefing axis value hands the commander; nothing for the baseline. */
export function briefingLines(value: TeamSetupOverrides['commanderBriefing']): readonly string[] {
  if (value === 'speedrun-route') return SPEEDRUN_ROUTE
  return []
}
