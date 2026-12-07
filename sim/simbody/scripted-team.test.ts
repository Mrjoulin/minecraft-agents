// Done when (task P8): a three-agent team plays M0-M8 in SimBody in under a minute of wall time, and the
// run is the same every time for one seed. The policy in __fixtures__ is test code, never shown to agents.
import { describe, expect, it } from 'vitest'
import { checkEventPayload, type RunEvent } from '../../src/contracts/index.js'
import { createFacts } from '../../src/knowledge/index.js'
import { playAna } from './__fixtures__/ana.js'
import { playBram } from './__fixtures__/bram.js'
import { playCleo } from './__fixtures__/cleo.js'
import { createGates } from './__fixtures__/script-kit.js'
import { createSimWorld, MILESTONE_IDS, type SimWorld } from './index.js'

const SEED = 20260612
const WALL_LIMIT_MS = 60_000
const facts = createFacts('1.21.4')

/** Runs the three scripted agents at once; a failing or deadlocked script is reported as an error. */
async function playTeam(seed: number): Promise<SimWorld> {
  const world = createSimWorld({ seed, agents: ['Ana', 'Bram', 'Cleo'], facts })
  const gates = createGates()
  const errors: unknown[] = []
  let finished = 0
  const track = (play: Promise<void>) =>
    play.then(
      () => {
        finished++
      },
      (error: unknown) => {
        errors.push(error)
      },
    )
  const team = [
    track(playAna(world.bodyFor('Ana'), gates)),
    track(playBram(world.bodyFor('Bram'), gates)),
    track(playCleo(world.bodyFor('Cleo'), gates)),
  ]
  await world.runUntilIdle()
  if (errors.length > 0) throw errors[0]
  if (finished < team.length) throw new Error('the team deadlocked: no skill is running and a script waits')
  return world
}

function summary(world: SimWorld): string {
  return JSON.stringify({
    reached: world.measure().reached,
    events: world.events().length,
    state: world.state().agents,
  })
}

describe('scripted team in SimBody', () => {
  it('reaches M8 (dragon dead) through every milestone in under a minute of wall time', async () => {
    const started = Date.now()
    const world = await playTeam(SEED)
    const wallMs = Date.now() - started

    const measured = world.measure()
    expect(measured.reached.map((m) => m.id)).toEqual([...MILESTONE_IDS])
    expect(world.state().flags.dragonHealth).toBe(0)
    expect(wallMs).toBeLessThan(WALL_LIMIT_MS)
  })

  it('reaches the late milestones in dependency order', async () => {
    const times = new Map((await playTeam(SEED)).measure().reached.map((m) => [m.id, m.gameMs]))
    const at = (id: string) => times.get(id as (typeof MILESTONE_IDS)[number]) ?? Number.NaN
    expect(at('M0')).toBeLessThan(at('M2'))
    expect(at('M4')).toBeLessThan(at('M7'))
    expect(at('M6')).toBeLessThan(at('M7'))
    expect(at('M7')).toBeLessThan(at('M8'))
  })

  it('is deterministic for a fixed seed and differs for another one', async () => {
    const first = summary(await playTeam(SEED))
    const second = summary(await playTeam(SEED))
    const other = summary(await playTeam(SEED + 1))
    expect(second).toBe(first)
    expect(other).not.toBe(first)
  })

  it('writes skill and milestone events that match the event contracts', async () => {
    const events: readonly RunEvent[] = (await playTeam(SEED)).events()
    const structured = events.filter((e) => e.kind === 'skill.start' || e.kind === 'skill.end')
    expect(structured.length).toBeGreaterThan(100)
    for (const event of structured) {
      expect(checkEventPayload(event.kind as 'skill.end', event)).toEqual({ ok: true })
    }
    expect(events.filter((e) => e.kind === 'milestone')).toHaveLength(MILESTONE_IDS.length)
  })
})
