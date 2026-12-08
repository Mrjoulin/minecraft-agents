// Runner services with real team runs: the default services plus the team launcher. Shared by every
// entry point that runs team scenarios (`npm run sim`, the chain runner, the ablations).
import type { AppConfig } from '../../src/config/index.js'
import { createDefaultServices, type RunServices } from '../runner/index.js'
import { teamStubPolicy } from '../stubs/index.js'
import { createTeamLauncher } from './launcher.js'

export function createTeamRunServices(config: AppConfig): RunServices {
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
