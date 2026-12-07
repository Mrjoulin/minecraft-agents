// Runner services with real team runs: the default services plus the team launcher (sim/team).
import type { AppConfig } from '../config/index.js'
import { createDefaultServices, type RunServices } from '../../sim/runner/index.js'
import { teamStubPolicy } from '../../sim/stubs/index.js'
import { createTeamLauncher } from '../../sim/team/index.js'

export function teamRunServices(config: AppConfig): RunServices {
  return {
    ...createDefaultServices(),
    teamLauncher: createTeamLauncher({
      hearing: config.hearing,
      orderRadius: config.orderRadius,
      sightRadius: config.sightRadius,
      llm: config.llm,
      stub: teamStubPolicy,
    }),
  }
}
