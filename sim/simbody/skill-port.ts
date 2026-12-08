// SimBody as a SkillPort (contracts), so agent runtimes and minds run unchanged on the simulator.
import type { SkillPort, SkillPortRunOptions } from '../../src/contracts/index.js'
import type { SimBodyHandle } from './body-handle.js'

export function simSkillPort(body: SimBodyHandle): SkillPort {
  return Object.freeze({
    list: () => body.skills.map((s) => ({ name: s.name, description: s.description, args: {} })),
    has: (name: string) => body.skills.some((s) => s.name === name),
    run: (name: string, args: unknown, options?: SkillPortRunOptions) =>
      body.call(name, args, options?.signal),
    check: (name: string, args: unknown) => body.check(name, args),
    places: () => body.places(),
    estimate: (name: string, args: unknown) => body.estimate(name, args),
  })
}
