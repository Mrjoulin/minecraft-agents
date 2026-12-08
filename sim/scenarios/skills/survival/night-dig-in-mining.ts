// Skill scenario (S2): one night from dusk spent in a dug-in hole, mining from it until dawn.
import { z } from 'zod'
import type { SkillScenarioContext } from '../../../runner/index.js'
import { markerReached, markPassed, skillScenario } from '../../../suite/index.js'

const MINER = 'Miner'
const NIGHT_RULES = { mobs: true, daylightCycle: true, time: 'dusk' } as const
const TIME_REPLY = /^The time is (\d+)$/
const HoleReceipt = z.object({
  method: z.literal('hole'),
  day: z.int().positive(),
  mined: z.record(z.string(), z.number()).optional(),
})

export default skillScenario({
  id: 'night-dig-in-mining',
  phase: 'm1',
  skills: ['survive_night'],
  agents: [{ name: MINER, at: 'camp', kit: 'iron-age' }],
  rules: NIGHT_RULES,
  success: (view) => view.team.deaths === 0 && markerReached(view),
  timeoutMinutes: 20,
  suites: ['nightly'],
})

async function readDay(rcon: SkillScenarioContext['rcon']): Promise<number | undefined> {
  const day = Number(TIME_REPLY.exec((await rcon.query('time query day')).trim())?.[1])
  return Number.isSafeInteger(day) ? day : undefined
}

/** Marks a pass only for a dawn the server confirms, reached in a hole; records what was mined. */
export async function act(ctx: SkillScenarioContext): Promise<void> {
  const startDay = await readDay(ctx.rcon)
  if (startDay === undefined || ctx.signal.aborted) return
  const result = await ctx.invokeSkill(MINER, 'survive_night', { mine: true })
  if (!result.ok) {
    ctx.record('error', { where: 'night-dig-in-mining', message: `${result.code}: ${result.detail}` })
    return
  }
  const receipt = HoleReceipt.safeParse(result.out)
  const serverDay = await readDay(ctx.rcon)
  if (!receipt.success || receipt.data.day !== startDay + 1 || serverDay !== receipt.data.day) {
    ctx.record('error', {
      where: 'night-dig-in-mining',
      message: `unverified dawn: ${JSON.stringify(result.out)}`,
    })
    return
  }
  ctx.record('gm', {
    text: `Dawn ${receipt.data.day} in a hole; mined ${JSON.stringify(receipt.data.mined ?? {})}`,
  })
  await markPassed(ctx.rcon, MINER)
}
