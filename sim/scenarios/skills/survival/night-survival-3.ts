// Skill scenario (S2): three consecutive dawns after a dusk start with natural mobs.
import { z } from 'zod'
import type { SkillScenarioContext } from '../../../runner/index.js'
import { markerReached, markPassed, skillScenario } from '../../../suite/index.js'

const SURVIVOR = 'Survivor'
const NIGHTS = 3
const SURVIVED_MINUTES = 48.5
const RETRY_MS = 250
const NIGHT_RULES = { mobs: true, daylightCycle: true, time: 'dusk' } as const
const TIME_REPLY = /^The time is (\d+)$/
const DawnReceipt = z.object({ method: z.enum(['sleep', 'shelter', 'hole']), day: z.int().positive() })

export default skillScenario({
  id: 'night-survival-3',
  phase: 'm1',
  skills: ['survive_night', 'eat', 'equip_best'],
  agents: [{ name: SURVIVOR, at: 'camp', kit: 'iron-age' }],
  rules: NIGHT_RULES,
  success: (view) => view.gameMinutes >= SURVIVED_MINUTES && view.team.deaths === 0 && markerReached(view),
  timeoutMinutes: 55,
  suites: ['nightly'],
})

async function readDay(rcon: SkillScenarioContext['rcon']): Promise<number | undefined> {
  const reply = await rcon.query('time query day')
  const day = Number(TIME_REPLY.exec(reply.trim())?.[1])
  return Number.isSafeInteger(day) ? day : undefined
}

function unverified(ctx: SkillScenarioContext, message: string): false {
  ctx.record('error', { where: 'night-survival-3', message })
  return false
}

async function verifyDawn(ctx: SkillScenarioContext, expectedDay: number, out: unknown): Promise<boolean> {
  const receipt = DawnReceipt.safeParse(out)
  if (!receipt.success) return unverified(ctx, `Invalid dawn receipt for day ${expectedDay}`)
  const { day, method } = receipt.data
  if (day !== expectedDay) return unverified(ctx, `Expected dawn ${expectedDay}, got ${day}`)

  const serverDay = await readDay(ctx.rcon)
  if (ctx.signal.aborted) return false
  if (serverDay !== day)
    return unverified(ctx, `Dawn ${day} unverified by server day ${serverDay ?? 'unknown'}`)
  ctx.record('gm', { text: `Verified dawn ${day} from survive_night (${method})` })
  return true
}

async function waitForRetry({ clock, signal }: SkillScenarioContext): Promise<void> {
  if (signal.aborted) return
  let cancel: () => void = () => undefined
  const stopped = new Promise<void>((resolve) => {
    cancel = () => {
      resolve()
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
  try {
    await Promise.race([clock.sleep(RETRY_MS), stopped])
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

async function surviveToDawn(ctx: SkillScenarioContext, expectedDay: number): Promise<boolean> {
  const { invokeSkill, rcon, signal } = ctx
  const cancelled = () => signal.aborted
  while (!cancelled()) {
    const result = await invokeSkill(SURVIVOR, 'survive_night')
    if (cancelled()) return false
    if (result.ok) return verifyDawn(ctx, expectedDay, result.out)
    if (result.code !== 'CANCELLED') {
      return unverified(ctx, `Dawn ${expectedDay} unverified (${result.code}): ${result.detail}`)
    }

    await waitForRetry(ctx)
    if (cancelled()) return false
    const serverDay = await readDay(rcon)
    if (cancelled()) return false
    if (serverDay !== expectedDay - 1) {
      return unverified(
        ctx,
        `Dawn ${expectedDay} unverified after interruption at server day ${serverDay ?? 'unknown'}`,
      )
    }
  }
  return false
}

/** Records the marker only after the skill has returned three consecutive, server-confirmed dawns. */
export async function act(ctx: SkillScenarioContext): Promise<void> {
  const { invokeSkill, rcon, signal } = ctx
  const cancelled = () => signal.aborted
  if (cancelled()) return
  const startDay = await readDay(rcon)
  if (cancelled()) return
  if (startDay === undefined) {
    unverified(ctx, 'Could not verify the server day at the start of the survival scenario')
    return
  }

  for (let night = 1; night <= NIGHTS; night++) {
    await invokeSkill(SURVIVOR, 'equip_best')
    if (!(await surviveToDawn(ctx, startDay + night))) return
  }
  if (!cancelled()) await markPassed(rcon, SURVIVOR)
}
