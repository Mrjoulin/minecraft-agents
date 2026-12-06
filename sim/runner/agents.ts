// Connects the bots of a skill scenario (adapter around createBotBody) and reads what they carry.
import { createBotBody, type BotBody } from '../../src/body/index.js'
import { errorMessage, withTimeout } from '../../src/runtime/index.js'
import type { SkillRunner } from './skill-invoker.js'
import type { AgentsConnect, ConnectOptions, RunAgent } from './types.js'

function toSkillRunner(handle: BotBody): SkillRunner {
  return Object.freeze({
    has: (skill: string) => handle.hasSkill(skill),
    run: (skill: string, args: unknown, signal: AbortSignal) => handle.executeSkill(skill, args, { signal }),
  })
}

function toRunAgent(name: string, handle: BotBody): RunAgent {
  const { bot } = handle
  return Object.freeze({
    name,
    body: handle.body,
    skills: toSkillRunner(handle),
    isSettled: () => {
      // `entity` is undefined until the bot has spawned, although the typings say otherwise.
      const entity = bot.entity as typeof bot.entity | undefined
      return entity?.onGround === true
    },
    close: () => {
      bot.quit()
    },
  })
}

/** Connects every name in turn and waits for each to spawn; on any failure quits the ones already in. */
export async function connectBotAgents(options: ConnectOptions): Promise<AgentsConnect> {
  const server = { host: '127.0.0.1', port: options.port, version: options.mcVersion }
  const agents: RunAgent[] = []
  for (const name of options.names) {
    if (options.signal.aborted) break
    const handle = createBotBody(name, { server, record: options.record, clock: options.clock })
    const agent = toRunAgent(name, handle)
    agents.push(agent)
    try {
      await withTimeout(handle.ready, options.timeoutMs, `${name} joining`)
    } catch (err) {
      agents.forEach((a) => {
        a.close()
      })
      return { ok: false, message: `${name} could not join the server: ${errorMessage(err)}` }
    }
  }
  if (options.signal.aborted) {
    agents.forEach((a) => {
      a.close()
    })
    return { ok: false, message: 'cancelled while the agents joined' }
  }
  return { ok: true, agents }
}
