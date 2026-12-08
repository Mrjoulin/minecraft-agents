// Every place a pool world records. The structure places come from a survey; `camp`/`spawn`, `forest`,
// `nether-entry` and `end-arrival` are the start places the milestone scenarios (sim/scenarios/milestones)
// name, so a world that has all of them can run any of those scenarios.
import type { ServerConsole } from '../../src/gm/index.js'
import { findForest } from './forest.js'
import type { Place } from './manifest.js'
import { netherPoint } from './place-rules.js'
import { ensureEndPlatform, findNetherFloor } from './probes.js'
import { surveyWorld, type Survey } from './survey.js'

export interface WorldPlaces {
  readonly places: Readonly<Record<string, Place>>
  readonly stats: Readonly<Record<string, number>>
  readonly survey: Survey
  /** Required places that could not be recorded, with the reason. */
  readonly problems: readonly string[]
}

type Progress = (line: string) => void

async function startPlaces(
  rcon: ServerConsole,
  survey: Survey,
  progress: Progress,
): Promise<{ places: Record<string, Place>; stats: Record<string, number>; problems: string[] }> {
  const places: Record<string, Place> = { ...survey.places }
  const stats: Record<string, number> = { ...survey.stats }
  const problems: string[] = survey.missing.map((name) => `${name} not found`)
  if (!survey.spawnDry) problems.push('spawn is not dry land')
  const spawnPlace: Place = { x: survey.spawn.x, z: survey.spawn.z, dimension: 'overworld' }
  places.spawn = spawnPlace
  // A camp in water would drown every agent that starts there, so a wet spawn gets no camp.
  if (survey.spawnDry) places.camp = spawnPlace
  const forest = await findForest(rcon, survey.spawn)
  if (forest) {
    places.forest = { x: forest.spot.x, z: forest.spot.z, dimension: 'overworld' }
    stats.forest = forest.distanceFromSpawn
    progress(
      `forest: [${forest.spot.x}, ${forest.spot.z}] ${forest.spot.logs} trunks, ${forest.distanceFromSpawn} from spawn`,
    )
  } else problems.push('no dry forest spot found')
  return { places, stats, problems }
}

/** Surveys the running server's world and records every start place; problems are listed, never thrown. */
export async function recordPlaces(rcon: ServerConsole, progress: Progress): Promise<WorldPlaces> {
  const survey = await surveyWorld(rcon)
  progress(
    `spawn [${survey.spawn.x}, ${survey.spawn.z}] dry=${survey.spawnDry}; structures ${JSON.stringify(survey.stats)}`,
  )
  const { places, stats, problems } = await startPlaces(rcon, survey, progress)
  const exit = await findNetherFloor(rcon, netherPoint(survey.spawn))
  if (exit) {
    places['nether-entry'] = { x: exit.x, y: exit.y, z: exit.z, dimension: 'the_nether' }
    progress(`nether-entry: [${exit.x}, ${exit.y}, ${exit.z}]`)
  } else problems.push('no standable Nether floor under spawn')
  const arrival = await ensureEndPlatform(rcon)
  places['end-arrival'] = { x: arrival.x, y: arrival.y, z: arrival.z, dimension: 'the_end' }
  progress(`end-arrival: [${arrival.x}, ${arrival.y}, ${arrival.z}]`)
  return { places, stats, survey, problems }
}
