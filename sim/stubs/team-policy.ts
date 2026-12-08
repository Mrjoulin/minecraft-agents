// Scripted replies for team runs with `--llm stub` (task #118): lets the whole team pipeline — commander,
// mission bus, worker minds, persona hooks, memory — run on a real server without a model. It is a test
// fixture, deliberately trivial (everyone gathers logs, then walks back to a chest and to where it joined if its prompt lists them), never an agent policy and never used live.
import type { CompletionRequest, StubPolicy } from '../../src/llm/index.js'

const LOGS_EACH = 4
const COMMANDER = 'Commander'

/** The worker names from the commander's prompt line "Team: Bram, Lina, Odo." */
function teamOf(user: string): readonly string[] {
  const line = /^Team: (.*)\.$/m.exec(user)?.[1] ?? ''
  return line
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean)
}

function commanderStrategy(user: string) {
  const team = teamOf(user)
  return {
    thought: 'Stub strategy for a pipeline test.',
    approach: 'Gather logs.',
    milestones: [
      {
        id: 'm1',
        text: 'Logs gathered',
        doneWhen: { op: 'has', who: 'team', item: 'oak_log', count: LOGS_EACH * team.length },
        status: 'active',
      },
    ],
    assumptions: [],
    risks: [],
    tasks: team.map((owner, i) => ({
      id: `t${i + 1}`,
      milestone: 'm1',
      owner,
      objective: 'Gather logs',
      doneWhen: { op: 'has', who: { agent: owner }, item: 'oak_log', count: LOGS_EACH },
      dependsOn: [],
      deadline: null,
    })),
  }
}

function commanderReply(user: string) {
  if (user.includes('Write your strategy')) return commanderStrategy(user)
  return { thought: 'Stub review.', beliefs: {}, decisions: [], watch: null }
}

/** Place names the worker's prompt lists ("- chest-1: chest at ..."), in the order listed. */
function placesListed(user: string): readonly string[] {
  return [...user.matchAll(/^- ([a-z][a-z0-9_-]*): \S+ at -?\d+ -?\d+ -?\d+ \(/gm)].map((m) => m[1] ?? '')
}

/** After the logs, walk back to the first chest the worker lists and then to where it joined (when listed). */
function returnSteps(user: string) {
  const places = placesListed(user)
  const wanted = [places.find((p) => p.startsWith('chest-')), places.find((p) => p === 'spawn')]
  return wanted.flatMap((place) =>
    place ? [{ do: `walk back to ${place}`, skill: 'return_to', args: { place } }] : [],
  )
}

function workerReply(user: string) {
  if (user.includes('new mission')) {
    return {
      thought: 'Stub plan.',
      say: 'On it.',
      answer: 'accept',
      reason: null,
      lookups: [],
      steps: [{ do: 'gather logs', skill: 'collect_logs', args: { count: LOGS_EACH } }, ...returnSteps(user)],
    }
  }
  return {
    thought: 'Stub has no other plan.',
    say: '',
    answer: null,
    reason: 'I do not know another way.',
    lookups: [],
    steps: [],
  }
}

export const teamStubPolicy: StubPolicy = (request: CompletionRequest) =>
  request.agent === COMMANDER ? commanderReply(request.user) : workerReply(request.user)
