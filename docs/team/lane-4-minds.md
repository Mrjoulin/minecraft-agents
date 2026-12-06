# Lane 4: Minds and coordination

Brief for the agent of lane 4. Start it with: "Read `docs/team/lane-4-minds.md` and work through
it." The team rules are in [README.md](README.md); they apply to every task below.

You build how agents think, remember and talk: the mission protocol, memory, the agent runtime,
the worker mind, personas in the long game and the commander's evidence about its workers.

## Read first

- [AGENTS.md](../../AGENTS.md), especially the rules of the experiment: most of them are yours to
  protect. [CODE_GUIDELINES.md](../CODE_GUIDELINES.md)
- [02 Architecture](../dragon/02-architecture.md): all of it
- [03 Planning and status](../dragon/03-planning-and-status.md): worker plans and status reports
- `src/contracts/missions.ts`, `plans.ts`, `persona.ts`, `speech.ts`, `observations.ts`;
  `src/coordination/`, `src/personas/`, `src/agents/`, `src/llm/`

## Tasks, in order

"Done when" for each task is in the [task graph](../dragon/05-task-graph.md#51-task-list).

| #   | Task   | What                                                         | Waits for                   | Notes                                                                                                                                                                            |
| --- | ------ | ------------------------------------------------------------ | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | —      | Persona hook contract for skills                             | —                           | **Week 1, small contract PR.** Today `PersonaHooks` is hut-specific. Draft a general version (e.g. `beforeSkill(name, args)` → allow / refuse note) so lanes 2 and 3 can call it |
| 1   | **A2** | Mission protocol: packets, answers, reports, couriers        | —                           | In `src/coordination/`, over the speech bus; orders count only within 6 blocks                                                                                                   |
| 2   | **K4** | Per-agent memory (SQLite)                                    | —                           | New module `src/memory/`; add its row to the dependency rules. One store per agent, never shared                                                                                 |
| 3   | **A1** | Agent runtime 2.0: async deliberation, queues, watchdogs     | S1 (lane 3), P3 (done)      | `src/agents/runtime/`; LLM `stub` mode until real runs                                                                                                                           |
| 4   | **A3** | Worker mind 2.0: own step plans, re-planning, status reports | A1, A2, K2, K3 (lane 5), K4 | `src/agents/worker/`; test with task scenarios (a scripted commander sends one mission)                                                                                          |
| 5   | **A5** | Personas for the long game: hooks in every skill, motives    | A3                          | Every trait and motive must be visible in at least two phases                                                                                                                    |
| 6   | **A6** | Evidence and beliefs 2.0                                     | A4 (lane 5)                 | `src/agents/commander/beliefs/` and the observer; start from recorded runs                                                                                                       |
| 7   | **E2** | Metrics and reports (`sim report`)                           | P6, P7 (lane 1)             | New module `sim/report/`; the tables from doc 01 §1.5                                                                                                                            |

## Files

You own `src/coordination/`, `src/memory/`, `src/personas/`, `src/llm/`, `src/agents/runtime/`,
`src/agents/worker/`, `src/agents/commander/beliefs/` and the observer, the worker prompts and
`sim/report/`. Lane 5 owns the commander mind and its prompts; agree with lane 5 early on the
runtime interface A4 will use.

## Things to protect

- `agents` never imports `body`, `personas` or `gm`. A worker gets its own persona hooks and skills
  as interfaces at construction time; the commander never sees personas.
- Workers do not share memory; information moves only through speech, and speech only through the
  bus with its distances (whisper 4, talk 14, shout 40). Mission packets, reports and couriers too.
- Outgoing speech passes the non-disclosure guard (`src/personas/guard.ts`).
- Prompts live in `src/agents/prompts/`, each with a reply schema, and never contain strategy,
  phase lists, item counts or game facts. Facts reach agents only through lookup tools (K1, K2).
- Reported progress (what agents say) and measured progress (what the Game Master sees) never
  mix; measured progress is never fed back to agents.
- Give the LLM enough `maxTokens` for JSON replies; truncated JSON was a common failure.

## LLM use

Record a real run once (`record` mode), then develop against `replay`. Use `stub` for tests. Live
batches only for measurements, and only when the team agrees, since all lanes share one rate limit.

## After each task

Open the PR to `main` with the task ID, the test or scenario, and for minds the numbers from doc 01
(idle share, completion without follow-up, report accuracy).
