import { Vec3 } from 'vec3'
import { failed, succeeded, type FailureCode, type SkillResult } from '../../../contracts/index.js'
import { errorMessage, position, type Position } from '../../../runtime/index.js'
import { toPosition, type BodyContext } from '../../context.js'

const MAX_STEP = 1
const MIN_STEP = 0.2
const DISTANCE_TOLERANCE = 0.0001
const STEP_TIMEOUT_MS = 1_500
const LEVEL_TOLERANCE = 0.02
const START_TOLERANCE = 0.04
export const END_STEP_CORRIDOR_TOLERANCE = 0.12
const PLAYER_HALF_WIDTH = 0.3
export const END_STEP_BRAKING_SPACE = 0.4
const BRAKE_BEFORE_TARGET = 0.25
const ARRIVAL_TOLERANCE = 0.2
const REST_SPEED = 0.02
const MAX_WALK_SPEED = 0.16
const AIR = new Set(['air', 'cave_air', 'void_air'])
// These surfaces have different friction in the client physics or deal contact damage.
const UNSAFE_FLOOR = new Set(['ice', 'packed_ice', 'frosted_ice', 'blue_ice', 'slime_block', 'magma_block'])
const OTHER_CONTROLS = ['back', 'left', 'right', 'jump', 'sprint', 'sneak'] as const

type Ctx = Pick<BodyContext, 'bot' | 'clock'>
type Bot = Ctx['bot']
type StepIssue =
  | { readonly code: FailureCode; readonly detail: string }
  | { readonly code: 'DANGER'; readonly detail: string; readonly interruptedBy: 'displacement' }
type DisplacedEndStep = Extract<StepIssue, { interruptedBy: 'displacement' }> & {
  readonly ok: false
  readonly took: number
}
type StepResult = SkillResult<{ readonly position: Position }> | DisplacedEndStep
type InspectFooting = (bot: Bot, from: Position, to: Position) => 'supported' | 'unsupported' | 'unknown'

export function isDisplacedEndStep(result: SkillResult<unknown>): result is DisplacedEndStep {
  return (
    !result.ok &&
    result.code === 'DANGER' &&
    'interruptedBy' in result &&
    result.interruptedBy === 'displacement'
  )
}
interface Segment {
  readonly from: Position
  readonly to: Position
  readonly level: number
  readonly length: number
  readonly dx: number
  readonly dz: number
  readonly corridorTolerance: number
  readonly min: Position
  readonly max: Position
}

function checkedSegment(
  from: Position,
  to: Position,
  corridorTolerance = END_STEP_CORRIDOR_TOLERANCE,
): Segment | undefined {
  const x = to.x - from.x
  const z = to.z - from.z
  const length = Math.hypot(x, z)
  const level = Math.round(from.y)
  if (!Number.isFinite(length) || length < MIN_STEP || length > MAX_STEP + DISTANCE_TOLERANCE) return
  if (!Number.isSafeInteger(level) || ![from.y, to.y].every((y) => Math.abs(y - level) <= LEVEL_TOLERANCE))
    return
  const dx = x / length
  const dz = z / length
  const endX = to.x + dx * END_STEP_BRAKING_SPACE
  const endZ = to.z + dz * END_STEP_BRAKING_SPACE
  const min = position(
    Math.min(from.x, endX) - corridorTolerance,
    level,
    Math.min(from.z, endZ) - corridorTolerance,
  )
  const max = position(
    Math.max(from.x, endX) + corridorTolerance,
    level,
    Math.max(from.z, endZ) + corridorTolerance,
  )
  return { from, to, level, length, dx, dz, corridorTolerance, min, max }
}

function clearBodySpace(bot: Bot, { min, max, level }: Pick<Segment, 'min' | 'max' | 'level'>): boolean {
  const x0 = Math.floor(min.x - PLAYER_HALF_WIDTH)
  const z0 = Math.floor(min.z - PLAYER_HALF_WIDTH)
  const x1 = Math.ceil(max.x + PLAYER_HALF_WIDTH) - 1
  const z1 = Math.ceil(max.z + PLAYER_HALF_WIDTH) - 1
  if (![x0, x1, z0, z1].every(Number.isSafeInteger)) return false
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      const floor = bot.blockAt(new Vec3(x, level - 1, z))
      const feet = bot.blockAt(new Vec3(x, level, z))
      const head = bot.blockAt(new Vec3(x, level + 1, z))
      if (
        !floor ||
        UNSAFE_FLOOR.has(floor.name) ||
        !feet ||
        !head ||
        !AIR.has(feet.name) ||
        !AIR.has(head.name)
      )
        return false
    }
  }
  return true
}

function horizontalSpeed(bot: Bot): number {
  return Math.hypot(bot.entity.velocity.x, bot.entity.velocity.z)
}

function movementAvailable(bot: Bot): boolean {
  return bot.pathfinder.goal === null && OTHER_CONTROLS.every((control) => !bot.getControlState(control))
}

function onSupportedLevel(bot: Bot, level: number): boolean {
  return (
    bot.game.dimension === 'the_end' &&
    bot.entity.isValid &&
    bot.entity.onGround &&
    Math.abs(bot.entity.position.y - level) <= LEVEL_TOLERANCE
  )
}

function standingAtStart(bot: Bot, segment: Segment): boolean {
  return (
    onSupportedLevel(bot, segment.level) &&
    horizontalSpeed(bot) <= REST_SPEED &&
    Math.hypot(bot.entity.position.x - segment.from.x, bot.entity.position.z - segment.from.z) <=
      START_TOLERANCE
  )
}

function verifiedTerrain(bot: Bot, segment: Segment, inspect: InspectFooting): boolean {
  return inspect(bot, segment.min, segment.max) === 'supported' && clearBodySpace(bot, segment)
}

function fitVerifiedCorridor(bot: Bot, preferred: Segment, inspect: InspectFooting): Segment | undefined {
  if (verifiedTerrain(bot, preferred, inspect)) return preferred
  // Beside a rise the player can fit with a tighter tracking bound and the same room to brake.
  const narrow = checkedSegment(preferred.from, preferred.to, START_TOLERANCE)
  if (narrow && verifiedTerrain(bot, narrow, inspect)) return narrow
}

export function hasVerifiedEndStepTerrain(
  bot: Bot,
  from: Position,
  to: Position,
  inspect: InspectFooting,
): boolean {
  const segment = checkedSegment(from, to)
  return segment !== undefined && fitVerifiedCorridor(bot, segment, inspect) !== undefined
}

/** Verifies the body's current stance before a new action after a released step. */
export function hasVerifiedEndStance(bot: Bot, inspect: InspectFooting): boolean {
  const feet = toPosition(bot.entity.position)
  const level = Math.round(feet.y)
  return (
    Number.isSafeInteger(level) &&
    Number.isFinite(feet.x) &&
    Number.isFinite(feet.z) &&
    onSupportedLevel(bot, level) &&
    horizontalSpeed(bot) <= REST_SPEED &&
    movementAvailable(bot) &&
    !bot.getControlState('forward') &&
    inspect(bot, feet, feet) === 'supported' &&
    clearBodySpace(bot, { min: feet, max: feet, level })
  )
}

function travelOffset(bot: Bot, { from, dx, dz }: Segment) {
  const x = bot.entity.position.x - from.x
  const z = bot.entity.position.z - from.z
  return { along: x * dx + z * dz, across: x * dz - z * dx }
}

function observedAdvance(bot: Bot, segment: Segment, forwardHeld: boolean): number | StepIssue {
  if (bot.game.dimension !== 'the_end' || !bot.entity.isValid)
    return { code: 'DANGER', detail: 'Bot left the verified End world during the step' }
  if (!movementAvailable(bot) || bot.getControlState('forward') !== forwardHeld)
    return { code: 'DANGER', detail: 'End step no longer owns the movement controls' }

  const { along, across } = travelOffset(bot, segment)
  const speed = horizontalSpeed(bot)
  if (![along, across, speed, bot.entity.position.y].every(Number.isFinite))
    return { code: 'DANGER', detail: 'End step could not observe a finite position and speed' }
  if (
    along < -START_TOLERANCE ||
    along > segment.length + END_STEP_BRAKING_SPACE ||
    Math.hypot(Math.min(along, 0), across) > segment.corridorTolerance ||
    !onSupportedLevel(bot, segment.level) ||
    speed > MAX_WALK_SPEED
  )
    return { code: 'DANGER', detail: 'Bot left the verified End step', interruptedBy: 'displacement' }
  return along
}

function createTravel(bot: Bot, segment: Segment, inspect: InspectFooting) {
  let phase: 'facing' | 'walking' | 'braking' = 'facing'
  const terrainIssue = (): StepIssue | undefined =>
    verifiedTerrain(bot, segment, inspect)
      ? undefined
      : { code: 'DANGER', detail: 'End step no longer has verified support and clear body space' }

  function release(): void {
    if (phase !== 'walking') return
    phase = 'braking'
    bot.setControlState('forward', false)
  }

  function tick(): StepIssue | Position | undefined {
    if (phase === 'facing') return
    const terrain = terrainIssue()
    if (terrain) return terrain
    const along = observedAdvance(bot, segment, phase === 'walking')
    if (typeof along !== 'number') return along
    const brakeAt = Math.max(segment.length - BRAKE_BEFORE_TARGET, segment.length / 2)
    if (along >= brakeAt) release()
    if (phase !== 'braking' || horizontalSpeed(bot) > REST_SPEED) return
    const at = toPosition(bot.entity.position)
    if (Math.hypot(at.x - segment.to.x, at.z - segment.to.z) <= ARRIVAL_TOLERANCE) return at
    return { code: 'NO_PATH', detail: 'Bot stopped outside the checked destination tolerance' }
  }

  return {
    acquire(): StepIssue | undefined {
      if (!movementAvailable(bot) || bot.getControlState('forward') || !standingAtStart(bot, segment))
        return { code: 'DANGER', detail: 'End step requires an idle bot at the checked start' }
      const terrain = terrainIssue()
      if (terrain) return terrain
      phase = 'walking'
      bot.setControlState('forward', true)
    },
    terrainIssue,
    tick,
    release,
  }
}

function listenForStep({ bot, clock }: Ctx, signal: AbortSignal, travel: ReturnType<typeof createTravel>) {
  const started = clock.now()
  const elapsed = () => clock.now() - started
  let finish: (result: StepResult) => void = () => undefined
  let done = false
  const result = new Promise<StepResult>((resolve) => {
    finish = (outcome) => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      bot.off('physicsTick', onTick)
      bot.off('blockUpdate', onTerrain).off('chunkColumnUnload', onTerrain)
      bot.off('death', onUnsafe).off('game', onDimension).off('end', onUnsafe)
      travel.release()
      resolve(outcome)
    }
  })
  const fail = (code: FailureCode, detail: string) => {
    finish(failed(code, detail, elapsed()))
  }
  function report(check: () => StepIssue | Position | undefined): void {
    try {
      const outcome = check()
      if (!outcome) return
      if ('interruptedBy' in outcome) finish({ ...outcome, ok: false, took: elapsed() })
      else if ('code' in outcome) fail(outcome.code, outcome.detail)
      else finish(succeeded({ position: outcome }, elapsed()))
    } catch (error) {
      fail('INTERNAL', errorMessage(error))
    }
  }
  const onAbort = fail.bind(undefined, 'CANCELLED', 'End step cancelled')
  const onUnsafe = fail.bind(undefined, 'DANGER', 'Bot died, disconnected, or left the End during the step')
  const onTick = report.bind(undefined, travel.tick)
  const onTerrain = report.bind(undefined, travel.terrainIssue)
  const onDimension = () => {
    if (bot.game.dimension !== 'the_end') onUnsafe()
  }
  const timer = setTimeout(fail, STEP_TIMEOUT_MS, 'TIMEOUT', 'End step exceeded its time budget')
  signal.addEventListener('abort', onAbort, { once: true })
  bot.on('physicsTick', onTick)
  bot.on('blockUpdate', onTerrain).on('chunkColumnUnload', onTerrain)
  bot.on('death', onUnsafe)
  bot.on('game', onDimension)
  bot.on('end', onUnsafe)
  if (signal.aborted) onAbort()
  return { fail, report, result, done: () => done }
}

function runStep(ctx: Ctx, segment: Segment, inspect: InspectFooting, signal: AbortSignal) {
  const { bot } = ctx
  const travel = createTravel(bot, segment, inspect)
  const monitor = listenForStep(ctx, signal, travel)
  async function aim(): Promise<void> {
    // Forced Mineflayer look updates aim immediately without waiting for a movement packet.
    await bot.look(Math.atan2(-segment.dx, -segment.dz), bot.entity.pitch, true)
    if (!monitor.done()) monitor.report(() => travel.acquire())
  }
  if (!monitor.done()) {
    void aim().catch((error: unknown) => {
      monitor.fail('INTERNAL', errorMessage(error))
    })
  }
  return monitor.result
}

/** Walks one observed level segment, including room to coast after releasing forward. */
export function createEndWalkStep(inspect: InspectFooting) {
  const walking = new WeakSet<Bot>()
  return async (ctx: Ctx, from: Position, to: Position, signal: AbortSignal): Promise<StepResult> => {
    const { bot } = ctx
    if (signal.aborted) return failed('CANCELLED', 'End step cancelled', 0)
    const segment = checkedSegment(from, to)
    if (!segment) return failed('NO_PATH', 'Expected a short level End step', 0)
    if (walking.has(bot)) return failed('DANGER', 'An End step already owns this bot', 0)
    walking.add(bot)
    try {
      if (!movementAvailable(bot) || bot.getControlState('forward') || !standingAtStart(bot, segment))
        return failed('DANGER', 'End step requires an idle bot at the checked start', 0)
      const verified = fitVerifiedCorridor(bot, segment, inspect)
      if (!verified) return failed('DANGER', 'End step lacks verified support or clear body space', 0)
      return await runStep(ctx, verified, inspect, signal)
    } catch (error) {
      return failed('INTERNAL', errorMessage(error), 0)
    } finally {
      walking.delete(bot)
    }
  }
}
