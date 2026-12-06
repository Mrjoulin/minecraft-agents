// Scripted replies for LLM_MODE=stub in the hut demo: lets the whole pipeline run without a model.
// It is deliberately simple and is not an agent policy to learn from.
import type { CompletionRequest, StubPolicy } from '../../src/llm/index.js'

const SECTION_BY_WORKER: Readonly<Record<string, string>> = {
  Bram: 'north_wall',
  Lina: 'south_wall',
  Odo: 'east_wall',
}
const LATER_SECTIONS = ['west_wall', 'roof'] as const
const DIRECTION_BY_WORKER: Readonly<Record<string, string>> = { Bram: 'north', Lina: 'south', Odo: 'east' }
const FIRST_SECTION_REVIEWS = 3

const action = (type: string, extra: Record<string, unknown> = {}) => ({
  type,
  n: 0,
  direction: 'any',
  section: null,
  ...extra,
})

function commanderReply(user: string, reviews: number) {
  const team = Object.keys(SECTION_BY_WORKER)
  if (user.includes('first order')) {
    return {
      thought: 'Spread out and gather.',
      assignments: team.map((n) => ({
        agent: n,
        say: `${n}, gather 6 logs to the ${DIRECTION_BY_WORKER[n] ?? 'north'} and bring them to the chest.`,
      })),
    }
  }
  const who = team[reviews % team.length] ?? 'Bram'
  const section = reviews > FIRST_SECTION_REVIEWS ? LATER_SECTIONS[reviews % 2] : SECTION_BY_WORKER[who]
  return {
    thought: `Review ${reviews}.`,
    beliefs: Object.fromEntries(
      team.map((n) => [n, { guess: 'unknown', confidence: 0.1, evidence: 'stub' }]),
    ),
    decisions: user.includes('FINAL')
      ? []
      : [{ agent: who, kind: 'order', say: `${who}, build the ${section ?? 'roof'} now.` }],
    watch: 'hut',
  }
}

function workerReply({ system, user }: CompletionRequest) {
  const name = /You are (\w+),/.exec(system)?.[1] ?? ''
  const now = /NOW: (.*)/.exec(user)?.[1] ?? ''
  const gather = action('collect_logs', { n: 6, direction: DIRECTION_BY_WORKER[name] ?? 'any' })
  const build = /build the (\w+_wall|roof)/.exec(now)
  if (build)
    return { thought: 'Building.', say: 'On it.', action: action('build_section', { section: build[1] }) }
  if (now.includes('spoke to you') || now.includes('ran out of planks')) {
    return { thought: 'Gathering.', say: '', action: gather }
  }
  if (now.includes('gathered')) return { thought: 'More logs.', say: '', action: gather }
  return { thought: 'Waiting.', say: '', action: action('wait_at_camp') }
}

/** A fresh scripted policy; it counts the commander's reviews to vary its orders. */
export function createHutStubPolicy(): StubPolicy {
  let reviews = 0
  return (request) => {
    if (!request.system.startsWith('You are "Commander"')) return workerReply(request)
    if (!request.user.includes('first order')) reviews += 1
    return commanderReply(request.user, reviews)
  }
}
