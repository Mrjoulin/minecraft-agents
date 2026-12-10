// Builds the Body an agent's mind receives. The raw bot stays with the wiring code (viewer, Game Master).
import type { Bot } from 'mineflayer'
import {
  failed,
  type Body,
  type PlaceInfo,
  type RecordEvent,
  type SkillCheck,
  type SkillHooks,
  type SkillInfo,
  type SkillResult,
} from '../contracts/index.js'
import { errorMessage, type Clock } from '../runtime/index.js'
import { isAreaLit } from './area-light.js'
import { connectBot, type ServerAddress } from './connection.js'
import { countItems, toPosition, type BodyContext } from './context.js'
import { createSkillExecutor, type SkillRunOptions } from './executor.js'
import { watchDeaths } from './death-watch.js'
import { createMissionGate } from './mission-gate.js'
import { skillCatalogue } from './skill-catalogue.js'
import { createSkillRegistry, type RegisteredSkill } from './skill-registry.js'
import { createPlaceBook, markPlaceSkill, startPlaceScan } from './places/index.js'
import { createRetreatSkill, fight } from './skills/combat/index.js'
import { protectEndTravel, registerEndSkills, type EndCrystalAccess } from './skills/end/index.js'
import { registerNetherSkills } from './skills/nether/index.js'
import {
  followPlayer,
  goNear,
  holdNear,
  isBuilt,
  isDark,
  nearestEntity,
  onBlockChange,
  playerPosition,
  registerPrototypeSkills,
} from './skills/prototype/index.js'
import { shootSkill } from './skills/ranged/index.js'
import {
  attachSurvivalReflexes,
  brawlSkill,
  createSwimOutSkill,
  eatSkill,
  equipBestSkill,
  fleeSkill,
  sleepSkill,
  surviveNightSkill,
} from './skills/survival/index.js'
import { registerFoodSkills } from './skills/food/index.js'
import { registerNavigationSkills } from './skills/navigation/index.js'
import { registerMiningSkills } from './skills/mining/index.js'
import { registerStrongholdSkills } from './skills/stronghold/index.js'
import { registerCraftingSkills } from './skills/crafting/index.js'
import { registerPortalSkills } from './skills/portal/index.js'

/** What a persona hook factory may look at: the finished body, the light around it and nearby entity names. */
export interface HookWorld {
  readonly body: Body
  /** True when the place the bot stands in is lit (torches, or daylight reaching it). */
  readonly isAreaLit: () => boolean
  readonly entityName: (id: number) => string | null
}

/** How far a body sees a chest or a table when no run wiring says otherwise (the config's sight radius). */
const DEFAULT_SIGHT_BLOCKS = 28

export interface BodyDeps {
  readonly server: ServerAddress
  /** How far the body notices chests, tables, furnaces and portals for its place table. */
  readonly sightBlocks?: number
  readonly record: RecordEvent
  readonly clock: Clock
  readonly endCrystalAccess?: EndCrystalAccess
  /** Builds this body's persona hooks once the body exists; omitted means no persona. */
  readonly hooks?: (world: HookWorld) => SkillHooks | null
  /**
   * Turns on the survival reflexes (S2): the body flees or fights nearby hostile mobs and eats, pre-empting
   * the agent's own skill calls. Off by default so single-skill scenarios and the hut demo run unchanged.
   */
  readonly reflexes?: boolean
  /** Called with the likely cause each time this bot dies (`death-cause.ts`). */
  readonly onDeath?: (cause: string) => void
}

export interface BotBody {
  readonly body: Body
  readonly bot: Bot
  readonly ready: Promise<Bot>
  /** Tells a scenario adapter whether a named skill can be invoked. */
  readonly hasSkill: (name: string) => boolean
  /** Every registered skill with its description and argument schema (`skillPortOf` turns it into a SkillPort). */
  readonly listSkills: () => readonly SkillInfo[]
  /** Expected duration of a call in seconds, or null when the skill or arguments are unknown or it has none. */
  readonly estimateSkill: (name: string, args: unknown) => { readonly seconds: number } | null
  /** The places this body knows by name now: where it joined, what it saw, what it named itself. */
  readonly places: () => readonly PlaceInfo[]
  /** Form check of a call without running it: unknown skill, bad arguments, names the body cannot resolve. */
  readonly checkSkill: (name: string, args: unknown) => SkillCheck
  executeSkill(name: string, args: unknown, options?: SkillRunOptions): Promise<SkillResult<unknown>>
}

/** Registers every skill area on a fresh registry; returns it with the prototype skills the Body uses. */
function registerAllSkills(ctx: BodyContext, deps: Pick<BodyDeps, 'server' | 'endCrystalAccess'>) {
  const registry = createSkillRegistry<BodyContext>()
  const prototype = registerPrototypeSkills(registry, protectEndTravel(goNear))
  registry.register(eatSkill)
  registry.register(equipBestSkill)
  registry.register(fleeSkill)
  registry.register(createSwimOutSkill())
  registry.register(sleepSkill)
  registry.register(surviveNightSkill)
  registry.register(fight)
  registry.register(brawlSkill)
  registry.register(createRetreatSkill(fleeSkill))
  registry.register(shootSkill)
  registry.register(markPlaceSkill)
  registerNetherSkills(registry, ctx)
  registerEndSkills(registry, ctx, deps.server.version, deps.endCrystalAccess)
  registerFoodSkills(registry)
  registerNavigationSkills(registry)
  registerMiningSkills(registry)
  registerStrongholdSkills(registry)
  registerCraftingSkills(registry, deps.server.version)
  registerPortalSkills(registry)
  return { registry, prototype }
}

function createBodySkills(
  ctx: BodyContext,
  name: string,
  deps: Pick<BodyDeps, 'server' | 'endCrystalAccess' | 'reflexes'>,
  hooks: () => SkillHooks | null,
) {
  const gate = createMissionGate(deps.reflexes === true)
  const { registry, prototype } = registerAllSkills(ctx, deps)
  const executor = createSkillExecutor({
    agent: name,
    clock: ctx.clock,
    record: ctx.record,
    context: (reportProgress) => ({ ...ctx, reportProgress }),
    hooks,
  })

  /** Runs a skill at once, outside the priority chains (the reflexes run inside them already). */
  async function executeDirect(name: string, args: unknown, options?: SkillRunOptions) {
    const skill = registry.get(name)
    return skill ? executor.run(skill, args, options) : failed('INTERNAL', `Unknown skill: ${name}`, 0)
  }

  function executeSkill(name: string, args: unknown, options: SkillRunOptions = {}) {
    return gate.run(name, options, (o) => executeDirect(name, args, o))
  }

  async function runLegacy<Out>(skill: RegisteredSkill<BodyContext, Out>, args: unknown, fallback: Out) {
    const result = await gate.run(skill.name, {}, (o) => executor.run(skill, args, o))
    if (result.ok) return result.out
    if (result.code === 'INTERNAL') throw new Error(result.detail)
    return fallback
  }

  return {
    prototype,
    executeSkill,
    executeDirect,
    gate,
    runLegacy,
    ...skillCatalogue(registry, ctx),
  }
}

function bodyFor(
  ctx: BodyContext,
  skills: ReturnType<typeof createBodySkills>,
  name: string,
  lastPathError: () => string,
): Body {
  const { bot } = ctx
  const { prototype, runLegacy } = skills
  return Object.freeze({
    name,
    // `entity` is undefined until the bot has spawned, although the typings say otherwise.
    position: () => {
      const entity = bot.entity as Bot['entity'] | undefined
      return entity ? toPosition(entity.position) : null
    },
    timeOfDay: () => bot.time.timeOfDay,
    isDark: () => isDark(ctx),
    lastPathError,
    goNear: (position, range, timeoutMs) =>
      runLegacy(prototype.goNear, { position, range, timeoutMs }, false),
    approachPlayer: (name, range, timeoutMs, near) =>
      runLegacy(prototype.approachPlayer, { name, range, timeoutMs, near }, false),
    followEntity: (entity, ms) => runLegacy(prototype.followEntity, { id: entity.id, ms }, undefined),
    // While a reflex runs it owns the pathfinder: a background goal set now would cancel its flight.
    holdNear: (pos, range) => {
      if (!skills.gate.reflexActive()) holdNear(ctx, pos, range)
    },
    followPlayer: (name, distance) => skills.gate.reflexActive() || followPlayer(ctx, name, distance),
    stopMoving: () => {
      // setGoal(null), not stop(): stop() latches when idle and silently cancels the *next* walk.
      if (!skills.gate.reflexActive()) bot.pathfinder.setGoal(null)
    },
    playerPosition: (name) => playerPosition(ctx, name),
    nearestEntity: (names, maxDistance, from) => nearestEntity(ctx, names, maxDistance, from),
    isBuilt: (pos, pattern) => isBuilt(ctx, pos, pattern),
    onBlockChange: (listener) => onBlockChange(ctx, listener),
    count: (pattern) => countItems(bot, pattern),
    collectLogs: (count, options) => runLegacy(prototype.collectLogs, { count, options }, 0),
    depositToChest: (position, pattern, count) =>
      runLegacy(prototype.depositToChest, { position, pattern, count }, 0),
    withdrawFromChest: (position, pattern, count) =>
      runLegacy(prototype.withdrawFromChest, { position, pattern, count }, 0),
    readChest: (position, pattern) => runLegacy(prototype.readChest, { position, pattern }, 0),
    giveToPlayer: (name, pattern, count) => runLegacy(prototype.giveToPlayer, { name, pattern, count }, 0),
    craftPlanks: (count) => runLegacy(prototype.craftPlanks, { count }, 0),
    buildCells: (cells, options) =>
      runLegacy(prototype.buildCells, { cells, options }, { placed: 0, remaining: cells.length }),
    craftAndPlaceDoor: (spots) =>
      runLegacy(prototype.craftAndPlaceDoor, spots, { ok: false, step: 'timeout' }),
  } satisfies Body)
}

/** The body's place table, filled by a scan of what the bot can see. */
function placeBookFor(bot: Bot, name: string, deps: BodyDeps) {
  const places = createPlaceBook((place) => {
    deps.record('place', { agent: name, ...place })
  })
  startPlaceScan(bot, places, deps.sightBlocks ?? DEFAULT_SIGHT_BLOCKS, (err) => {
    deps.record('body', { agent: name, where: 'place scan', message: errorMessage(err) })
  })
  return places
}

/** Attaches the death watch and the survival reflexes (when the gate has chains); both end with the bot. */
function wireReflexes(ctx: BodyContext, skills: ReturnType<typeof createBodySkills>, deps: BodyDeps): void {
  const { bot, clock } = ctx
  const watch = deps.onDeath ? watchDeaths(bot, clock, deps.onDeath) : null
  const { chains } = skills.gate
  const reflexes =
    chains &&
    attachSurvivalReflexes(
      ctx,
      {
        submit: ({ chain, signal, run }) => chains.submit({ chain, signal, run: skills.gate.asReflex(run) }),
        execute: ({ skill, args }, signal) => skills.executeDirect(skill, args, { signal }),
      },
      { standDown: skills.gate.defendsItself },
    )
  bot.once('end', () => {
    watch?.close()
    void reflexes?.close()
    void chains?.close()
  })
}

/** Connects a bot for `name` and wraps it in a Body. */
export function createBotBody(name: string, deps: BodyDeps): BotBody {
  const { server, record, clock } = deps
  const { bot, ready } = connectBot(name, server)
  let lastError = 'unknown'
  let hooks: SkillHooks | null = null
  const places = placeBookFor(bot, name, deps)
  const ctx: BodyContext = Object.freeze({
    bot,
    record,
    clock,
    places,
    onPathError: (message: string) => {
      lastError = message
    },
    // Read on every skill start: the hooks need the body, which is built after the context.
    get hooks() {
      return hooks
    },
  })
  const skills = createBodySkills(ctx, name, deps, () => hooks)
  const body = bodyFor(ctx, skills, name, () => lastError)
  wireReflexes(ctx, skills, deps)
  hooks =
    deps.hooks?.({
      body,
      isAreaLit: () => isAreaLit(bot),
      entityName: (id) => (bot.entities as Partial<Record<number, { name?: string }>>)[id]?.name ?? null,
    }) ?? null
  return Object.freeze({
    body,
    bot,
    ready,
    hasSkill: skills.hasSkill,
    listSkills: skills.listSkills,
    estimateSkill: skills.estimateSkill,
    checkSkill: skills.checkSkill,
    places: () => places.list(),
    executeSkill: skills.executeSkill,
  })
}
