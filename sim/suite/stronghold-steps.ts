// Steps the S11 scenarios share: find the stronghold with two eye throws, and check the portal over RCON.
import { z } from 'zod'
import type { ServerConsole } from '../../src/gm/index.js'
import type { SkillScenarioContext } from '../runner/index.js'
import { positionAtOwnLevel } from './skill-args.js'

const BASELINE_BLOCKS = 260
const PASSED_REPLY = /Test passed/
const ThrowOut = z.object({ yaw: z.number().nullable() })
const TriangulateOut = z.object({ x: z.number(), z: z.number() })
const PortalOut = z.object({ portal: z.object({ x: z.number(), y: z.number(), z: z.number() }).nullable() })

export interface Corner {
  readonly x: number
  readonly z: number
}

/** The unit vector a flight with Minecraft yaw `yaw` degrees follows (yaw 0 is south, 90 is west). */
function flightDirection(yaw: number): Corner {
  const radians = (yaw * Math.PI) / 180
  return { x: -Math.sin(radians), z: Math.cos(radians) }
}

/** Walks the agent `BASELINE_BLOCKS` sideways of a flight, trying the left side first and the right if that fails. */
async function stepAside(ctx: SkillScenarioContext, agent: string, yaw: number): Promise<boolean> {
  const body = ctx.agents[agent]
  const here = body?.position()
  if (!body || !here) return false
  const along = flightDirection(yaw)
  for (const side of [1, -1]) {
    const target = {
      x: here.x - along.z * BASELINE_BLOCKS * side,
      z: here.z + along.x * BASELINE_BLOCKS * side,
    }
    const moved = await ctx.invokeSkill(agent, 'return_to', positionAtOwnLevel(body, target))
    if (moved.ok) return true
  }
  return false
}

/** Throws an eye, steps sideways, throws again and triangulates. Returns the stronghold corner or null. */
export async function locateByEyes(ctx: SkillScenarioContext, agent: string): Promise<Corner | null> {
  const first = await ctx.invokeSkill(agent, 'throw_eye')
  const heading = first.ok ? ThrowOut.safeParse(first.out) : null
  if (!heading?.success || heading.data.yaw === null) return null
  if (!(await stepAside(ctx, agent, heading.data.yaw))) return null
  const second = await ctx.invokeSkill(agent, 'throw_eye')
  if (!second.ok) return null
  const found = await ctx.invokeSkill(agent, 'triangulate')
  const corner = found.ok ? TriangulateOut.safeParse(found.out) : null
  return corner?.success ? corner.data : null
}

/** True when the End portal block stands at `at` (ground truth from the server, not the bot's view). */
export async function isPortalLit(
  rcon: ServerConsole,
  at: { x: number; y: number; z: number },
): Promise<boolean> {
  const [x, y, z] = [at.x, at.y, at.z].map(Math.floor)
  return PASSED_REPLY.test(await rcon.query(`execute if block ${x} ${y} ${z} minecraft:end_portal`))
}

/** Runs `open_end_portal` and returns where the portal is, or null when the skill failed. */
export async function openPortal(ctx: SkillScenarioContext, agent: string) {
  const opened = await ctx.invokeSkill(agent, 'open_end_portal')
  const parsed = opened.ok ? PortalOut.safeParse(opened.out) : null
  return parsed?.success ? parsed.data.portal : null
}
