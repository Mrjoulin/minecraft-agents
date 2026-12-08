// Runner services with real team runs (sim/team); kept here so the entry points keep one import.
import type { AppConfig } from '../config/index.js'
import type { RunServices } from '../../sim/runner/index.js'
import { createTeamRunServices } from '../../sim/team/index.js'

export function teamRunServices(config: AppConfig): RunServices {
  return createTeamRunServices(config)
}
