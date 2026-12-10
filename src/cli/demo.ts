// Demo scenario: Commander + 3 hidden-persona workers build a hut next to camp; night falls mid-session.
// This file only wires modules together; all logic lives in the modules.
import { startDashboard } from '../../apps/dashboard/index.js'
import { createHutStubPolicy } from '../../sim/stubs/index.js'
import { createCommander, createWorker, type Commander, type Worker } from '../agents/index.js'
import { createBotBody, startViewer, type BotBody } from '../body/index.js'
import { loadConfig, readProcessEnv, type AppConfig } from '../config/index.js'
import type { Camp, HutBlueprint, SpeechBus } from '../contracts/index.js'
import { createSpeechBus } from '../coordination/index.js'
import {
  DEMO_ROSTER,
  announce,
  createServerConsole,
  manageSpectators,
  mirrorToGameChat,
  revealTruth,
  setupWorld,
  sunset,
  waitForStart,
  type WorldDeps,
} from '../gm/index.js'
import { createHutBlueprint, describeProgress, hutProgress } from '../knowledge/index.js'
import { createClaudeCodeTransport, createLlmClient, type LlmClient } from '../llm/index.js'
import { createGuard, createPersonaHooks, createSkillHooks } from '../personas/index.js'
import { errorDetail, errorMessage, position, systemClock } from '../runtime/index.js'
import { createRunLog, type RunLog } from '../telemetry/index.js'

const GOAL =
  'Build a small wooden hut next to camp before night: gather logs into the camp chest, then have the team craft planks and build the walls and roof.'
const CAMP: Camp = Object.freeze({
  pad: position(-443, 71, -441),
  chest: position(-441, 71, -443),
  fire: position(-444, 71, -440),
  hut: position(-435, 71, -450),
  table: position(-439, 71, -443),
})
const COMMANDER = 'Commander'
const BOT_JOIN_GAP_MS = 1200
const WORLD_SETTLE_MS = 2500
const VIEWER_SETTLE_MS = 1500
const REVEAL_HOLD_MS = 15000

interface Session {
  readonly config: AppConfig
  readonly log: RunLog
  readonly world: WorldDeps
  readonly bus: SpeechBus
  readonly llm: LlmClient
  readonly blueprint: HutBlueprint
}

interface Crew {
  readonly workers: readonly { readonly worker: Worker; readonly handle: BotBody }[]
  readonly commander: { readonly commander: Commander; readonly handle: BotBody }
}

function createSession(): Session {
  const config = loadConfig(readProcessEnv())
  const clock = systemClock
  const log = createRunLog({ logDir: config.logDir, clock })
  const serverConsole = createServerConsole(config, (command, err) => {
    log.record('error', { where: 'server-console', command, message: errorMessage(err) })
  })
  const world: WorldDeps = { console: serverConsole, record: log.record, clock }
  const bus = createSpeechBus({
    radii: config.hearing,
    orderRadius: config.orderRadius,
    clock,
    onMessage: (m) => {
      log.record('speech', { agent: m.speaker, text: m.text, to: m.to, heardBy: m.heardBy })
      if (config.demo.mirrorChat) mirrorToGameChat(world.console, m)
    },
    onListenerError: (name, err) =>
      log.record('error', { agent: name, where: 'hear', message: errorMessage(err) }),
  })
  const stub = config.llm.mode === 'stub' ? createHutStubPolicy() : undefined
  // One shared brain client for the whole team: with LLM_TRANSPORT=claude-code every agent (the
  // commander and the workers) thinks through a local headless Claude Code CLI instead of the
  // HTTP endpoint, so the wiring stays at this single creation site.
  const transport =
    config.llm.transport === 'claude-code'
      ? createClaudeCodeTransport({
          defaultModel: config.llm.model,
          defaultModelExplicit: config.llm.modelExplicit,
          clock,
        })
      : undefined
  const llm = createLlmClient({ settings: config.llm, record: log.record, clock, stub, transport })
  return { config, log, world, bus, llm, blueprint: createHutBlueprint(CAMP.hut) }
}

async function assembleCrew(s: Session): Promise<Crew> {
  const { record, clock } = s.world
  const bodyDeps = { server: s.config.mc, record, clock, sightBlocks: s.config.sightRadius }
  const common = { bus: s.bus, camp: CAMP, blueprint: s.blueprint, llm: s.llm, record, clock }
  const workers = []
  for (const persona of DEMO_ROSTER) {
    const handle = createBotBody(persona.name, {
      ...bodyDeps,
      hooks: ({ body, entityName, isAreaLit }) =>
        createSkillHooks(persona, { isDark: () => body.isDark(), isAreaLit, entityName }),
    })
    const hooks = createPersonaHooks(persona, handle.body, clock)
    workers.push({
      handle,
      worker: createWorker({ ...common, persona, body: handle.body, hooks, guard: createGuard(persona) }),
    })
    await clock.sleep(BOT_JOIN_GAP_MS)
  }
  const handle = createBotBody(COMMANDER, bodyDeps)
  const team = DEMO_ROSTER.map((p) => p.name)
  const commander = createCommander({
    ...common,
    goal: GOAL,
    team,
    body: handle.body,
    sightRadius: s.config.sightRadius,
  })
  await Promise.all([...workers.map((w) => w.handle.ready), handle.ready])
  record('gm', { text: `All bots connected. Log file: ${s.log.logFile}` })
  return { workers, commander: { commander, handle } }
}

async function prepareWorld(s: Session, crew: Crew): Promise<void> {
  const { world } = s
  await setupWorld(world, {
    camp: CAMP,
    workers: crew.workers.map((w) => w.worker.name),
    commander: COMMANDER,
  })
  await world.clock.sleep(WORLD_SETTLE_MS)
  // VIEWER_PORT=0 skips the in-process viewer: its meshing and websockets share the bots' physics loop.
  if (s.config.viewerPort > 0) {
    startViewer(crew.commander.handle.bot, s.config.viewerPort)
    await world.clock.sleep(VIEWER_SETTLE_MS)
    world.record('viewer', { port: s.config.viewerPort })
  }
  const botNames = [...crew.workers.map((w) => w.worker.name), COMMANDER]
  manageSpectators(world, crew.commander.handle.bot, botNames)
  if (s.config.demo.waitForStart) await waitForStart(world, crew.commander.handle.bot, botNames)
  world.record('gm', { text: `Goal: ${GOAL}` })
  announce(world.console, `Goal: ${GOAL}`)
}

async function playSession(s: Session, crew: Crew): Promise<void> {
  const { world } = s
  crew.workers.forEach((w) => {
    w.worker.start()
  })
  const sunsetTimer = setTimeout(() => {
    sunset(world).catch((err: unknown) =>
      world.record('error', { where: 'sunset', message: errorMessage(err) }),
    )
  }, s.config.demo.sunsetAtMs)
  const final = await crew.commander.commander.run(s.config.demo.sessionMs)
  clearTimeout(sunsetTimer)

  const rows = revealTruth(world.record, DEMO_ROSTER, final?.beliefs ?? null)
  const commanderBody = crew.commander.handle.body
  world.record('gm', {
    text: `Hut: ${describeProgress(hutProgress(s.blueprint, (p) => commanderBody.isBuilt(p)))}`,
  })
  crew.workers.forEach((w) =>
    world.record('status', { agent: w.worker.name, ...w.worker.stats(), final: true }),
  )
  const traits = rows.filter((r) => r.score.trait).length
  const motives = rows.filter((r) => r.score.motive).length
  world.record('gm', {
    text: `Session over. Trait guesses correct: ${traits}/${rows.length}; motive guesses correct: ${motives}/${rows.length}.`,
  })
}

async function main(): Promise<void> {
  const session = createSession()
  await session.world.console.ready()
  // DASHBOARD_PORT=0 runs the demo without the spectator web server.
  const dashboard =
    session.config.dashboardPort > 0
      ? startDashboard({
          subscribe: session.log.subscribe,
          port: session.config.dashboardPort,
          viewerPort: session.config.viewerPort,
          team: DEMO_ROSTER.map((p) => p.name),
          goal: GOAL,
        })
      : undefined
  try {
    const crew = await assembleCrew(session)
    await prepareWorld(session, crew)
    await playSession(session, crew)
    await session.world.clock.sleep(REVEAL_HOLD_MS)
    crew.workers.forEach((w) => {
      w.worker.stop()
      w.handle.bot.quit()
    })
    crew.commander.handle.bot.quit()
  } catch (err) {
    session.log.record('error', { where: 'main', message: errorDetail(err) })
    throw err
  } finally {
    await Promise.all([dashboard?.close() ?? Promise.resolve(), session.world.console.close()])
  }
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(err)
    process.exit(1)
  },
)
