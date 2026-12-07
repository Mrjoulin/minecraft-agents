import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { failed } from '../../../contracts/index.js'
import { setup } from './__fixtures__/fight-dragon.js'

describe('fight_dragon footing', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  it('rechecks its footing and resumes after being displaced out of a checked approach', async () => {
    const fixture = setup()
    fixture.state.phase = 'approaching'
    fixture.dragon.position.x = 6
    fixture.walkStep.mockImplementationOnce(() => {
      fixture.bot.entity.position.x = 0.6
      return Promise.resolve(failed('DANGER', 'Bot left the verified End step', 150))
    })

    const outcome = fixture.run()
    await vi.advanceTimersByTimeAsync(500)
    expect(fixture.walkStep.mock.calls.length).toBeGreaterThan(1)
    fixture.controller.abort()
    await vi.advanceTimersByTimeAsync(200)
    await expect(outcome).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  })

  it('takes a verified lateral step when approaching the perch directly crosses a drop', async () => {
    const fixture = setup()
    fixture.state.phase = 'approaching'
    fixture.dragon.position.x = 6
    fixture.inspectFooting.mockImplementation((_bot, from, to) =>
      to.x === from.x ? 'supported' : 'unsupported',
    )

    const outcome = fixture.run()
    await vi.advanceTimersByTimeAsync(50)
    expect(fixture.walkStep.mock.calls[0]?.[2]).toMatchObject({ x: 0, y: 64, z: 1 })
    fixture.controller.abort()
    await vi.advanceTimersByTimeAsync(200)
    await expect(outcome).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  })

  it('creates recovery distance instead of drawing a bow beside the dragon at low health', async () => {
    const fixture = setup()
    fixture.bot.health = 6
    const outcome = fixture.run()
    await vi.advanceTimersByTimeAsync(50)

    expect(fixture.walkStep.mock.calls[0]?.[2].x).toBeLessThan(0)
    fixture.controller.abort()
    await vi.advanceTimersByTimeAsync(200)
    await expect(outcome).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
  })
})
