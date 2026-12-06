# 7. Technology stack and why

Versions are those current in December 2026. The general rule: keep what the prototype proved,
add a library only where it removes real work, and prefer one language end to end.

## 7.1 Summary

| Layer                | Choice                                                                                                                                          | Replaces / adds                            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Game                 | Minecraft Java Edition 1.21.4                                                                                                                   | Same as prototype                          |
| Server               | Paper 1.21.4 + Chunky (pre-generation), RCON                                                                                                    | Vanilla server + console pipe              |
| Bot bodies           | Mineflayer 4.39 + plugins (pathfinder vendored, pvp, armor-manager, auto-eat, tool, collectblock, minecrafthawkeye)                             | Adds combat, eating, bow plugins           |
| Language and runtime | TypeScript 6.0 on Node.js 22 LTS, run with `tsx`, checked with `tsc --noEmit`                                                                   | JavaScript                                 |
| Code quality         | Prettier, ESLint + typescript-eslint, dependency-cruiser, knip, git hooks ([CODE_GUIDELINES.md](../CODE_GUIDELINES.md))                         | Nothing enforced                           |
| Schemas              | zod 4                                                                                                                                           | Hand-written validators                    |
| LLM access           | Own gateway over the OpenAI-compatible API; OpenCode Go (DeepSeek v4.1 flash for workers)                                                       | Same provider, new modes and budgets       |
| Agent loop           | Own layered runtime (reflex / executor / deliberation)                                                                                          | Request-response loop                      |
| Planning             | Agents' own hierarchical plans (commander strategy → tasks → worker steps), versioned and form-checked; fact lookup tools over `minecraft-data` | Hand-written brief in the commander prompt |
| Memory               | SQLite via `better-sqlite3`, one file per agent per run                                                                                         | In-process objects                         |
| Rate limiting        | `p-queue`                                                                                                                                       | —                                          |
| Simulation           | Own scenario runner and orchestrator (Node `child_process`), optional Docker (`itzg/minecraft-server`)                                          | Manual runs                                |
| Telemetry            | JSONL events + own SSE dashboards (per-run view, Mission Control); Langfuse optional                                                            | Per-run dashboard only                     |
| Tests                | Vitest (unit, SimBody), own scenario harness (T3/T4), Playwright smoke test for dashboards                                                      | `node:test`                                |
| Video                | puppeteer-core + ffmpeg overlay pipeline                                                                                                        | Same as prototype                          |
| CI                   | GitHub Actions + self-hosted runner for scenarios                                                                                               | None                                       |

## 7.2 Decisions and alternatives

### Minecraft version: stay on 1.21.4

Mineflayer and `minecraft-data` support it fully, the prototype runs on it and our world
templates will be built for it. Newer versions add nothing the dragon run needs. We upgrade only
if a library we depend on drops 1.21.4.

### Server: Paper instead of vanilla

| Option             | For                                                                                                                                          | Against                                                                                |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| **Paper** (chosen) | Faster tick loop, plugin ecosystem (Chunky for pre-generation), separate dimension folders make checkpoints simple, first-class Docker image | Changes a few technical mechanics (duplication bugs, some redstone) that we do not use |
| Vanilla            | Exact game behaviour                                                                                                                         | Slower; no pre-generation plugin; one tick thread does everything                      |
| Fabric + Lithium   | Vanilla-exact behaviour with good performance                                                                                                | Mod setup per version; fewer ready-made tools for server admin                         |

If a mechanic we need behaves differently on Paper (for example piglin bartering or dragon AI),
the scenario runner can switch a scenario to vanilla with one setting.

**RCON instead of the console pipe.** The prototype wrote commands into a named pipe and could
not read answers. RCON returns the output of every command (`/locate`, `/data get`), works with
many servers on different ports and inside Docker. The password comes from the environment,
never from the repository.

### Bot bodies: Mineflayer, not AltoClef or unionclef

| Option                                          | For                                                                                                                          | Against                                                                                                                                                                                       |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Mineflayer** (chosen)                         | Headless, ~100 MB per bot, many bots in one process; JS API over everything we need; our prototype and Mindcraft use it; MIT | Weaker pathfinding than Baritone; several plugins unmaintained since 2022–2023                                                                                                                |
| AltoClef / unionclef (Fabric client + Baritone) | Proven: AltoClef beat the game alone in 2021; unionclef adds an MCP server with 60 tools                                     | One full game client per agent (1.5–3 GB RAM and a window or headless client each); Java mod development for every new skill; GPL-3.0; unionclef currently reaches the Nether but not the End |
| Mindcraft as a base                             | Large skill library, many providers, active                                                                                  | Its agent loop and global chat are exactly what we replace; we take its skills (MIT), not its framework                                                                                       |
| MineDojo / MineRL / Malmo                       | Research environments with benchmarks                                                                                        | Old game versions (1.11–1.16), Python, pixel-based RL focus; no multi-agent speech                                                                                                            |

With five bots per run and up to 20 runs in parallel, per-agent cost decides it: Mineflayer runs
the whole team in half a gigabyte, a Baritone client team would need more than ten. We pay with
our own work on pathfinding and combat, which is why the pathfinder is vendored into the repo
(task S5) and combat has its own tasks (S6, S7). AltoClef's speedrun tasks are our reference for
_what_ a working solution has to handle; they are not given to our agents.

### Language: TypeScript

- Mineflayer and its plugins are JavaScript, so the bodies must be in JS/TS. Splitting minds into
  Python (Voyager's approach) would add a bridge process per agent and a second toolchain.
- Five lanes developing in parallel against shared contracts (task P1) need the compiler to tell
  them when a contract changes. That is the main reason to move from JavaScript.
- The prototype is converted to TypeScript while it is moved into the new layout (task P0), so
  there is no long period of mixed JavaScript and TypeScript.
- `tsx` runs TypeScript directly without a build step; `tsc --noEmit` checks types in CI.
- **TypeScript 6.0, not 7.** TypeScript 7 (the native compiler) is out, but typescript-eslint,
  which runs our type-aware lint rules, supports only TypeScript below 6.1 (December 2026). We pin
  6.0.x and move when typescript-eslint supports 7.

### Schemas: zod

One schema per contract gives us runtime validation of LLM replies and scenario files plus static
types from the same definition. The prototype's hand-written validators did the same job with
more code and no types.

### LLM access: own gateway, no agent framework

- The gateway stays a thin client over the OpenAI-compatible API. Any provider works by changing
  the base URL; today that is OpenCode Go with DeepSeek v4.1 flash for workers. The commander's
  planning calls are rarer and harder, so E4 tests a stronger model from the same endpoint for
  the commander only.
- New in the gateway: `record / replay / stub` modes for tests, per-agent budgets, a global rate
  limit shared by parallel runs (`p-queue`), and latency/cost events.
- **Why not LangGraph.js, Mastra or an agents SDK.** These frameworks organise a request–response
  tool loop. Our agents are real-time: the body keeps running while the model thinks, reflexes
  pre-empt plans, and orders depend on game distance. We would use a small part of a framework
  and fight it for the rest. The runtime we need is about 500 lines of our own code.
- **MCP** is kept as an optional adapter: exposing a bot's skills over MCP lets someone drive or
  debug a bot from Claude Code or another client. In-process calls stay the main path because
  they are faster and simpler.

### Planning: the agents plan; code gives facts and checks form

The team gets only the goal; the plans are the agents' own
([03-planning-and-status.md](03-planning-and-status.md)).

| Option                                                                | For                                                                                                                                                                                                                    | Against                                                                                                                                            |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Agent-made hierarchical plans + fact tools + form checks** (chosen) | Plans come from the agents, which is the point of the project; plans can change during the game; facts from `minecraft-data` stop the model from inventing recipes; form checks make every plan measurable and visible | Plans will sometimes be poor; long horizons are hard for LLMs, so we need hierarchy, rolling horizons and many runs to measure it                  |
| Hand-written phase playbook (HTN) that the LLM fills in               | Reliable; GITM and Plan4MC used structured decomposition                                                                                                                                                               | Imposes our plan; the commander would only fill in names. Rejected. It could at most serve as a comparison baseline in E4, never inside agent runs |
| Classical planner (PDDL, e.g. Fast Downward) computing the plan       | Optimal plans                                                                                                                                                                                                          | Also imposes the plan; counts, durations and uncertain outcomes fit PDDL badly                                                                     |
| Free-text plans with no structure                                     | Simplest                                                                                                                                                                                                               | Cannot be measured, checked or shown in a dashboard; reports cannot be compared with reality                                                       |

The plan documents are JSON validated by zod schemas from the contracts (P1). Done-criteria are small
structured predicates (`has`, `at`, `placed`, `killed`, `in_dimension`, `all`, `any`) evaluated
by the Game Master, so progress is measured from the game state rather than from what agents say.

### Memory: SQLite

Memory queries are structured ("nearest known iron vein", "what did Bram say about the cave"),
so a relational store fits. `better-sqlite3` is synchronous and fast, and one file per agent is
easy to copy into a checkpoint. Node 22's built-in `node:sqlite` is still marked experimental, so
we do not depend on it yet. If free-text recall becomes necessary (searching reflections by
meaning), `sqlite-vec` adds vector search to the same file instead of a separate vector database.

### Simulation orchestration: own Node orchestrator

Our jobs are short-lived pairs of processes (server + agents) with ports, folders and a result
file. A few hundred lines with `child_process` handle that directly and start fastest on laptops.
Docker (`itzg/minecraft-server`) is supported for the shared lab machine and CI. Kubernetes or a
job system such as Temporal would be far more machinery than 20 parallel runs need.

### Telemetry: JSONL + own dashboards; Langfuse optional

Our important signals are domain events (milestones, missions, beliefs, idle/stuck), and the
dashboards that show them are small HTML pages fed by Server-Sent Events, as in the prototype.
Grafana with OpenTelemetry would need a metrics database and still need custom panels for
missions and beliefs. For prompt debugging (inspecting individual LLM calls with their inputs),
self-hosted Langfuse can be attached to the gateway later; until then the `llm` events in JSONL
are enough.

### Code quality tooling

The rules in [CODE_GUIDELINES.md](../CODE_GUIDELINES.md) are enforced by tools, so reviews can
focus on design.

| Need              | Choice                                                   | Alternatives considered                                                                                                                                                                                                         |
| ----------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Formatting        | **Prettier 3**                                           | Biome formats faster, but its linter cannot express our module-boundary rules, so we would run two tools anyway; neostandard keeps the prototype's style but formats through ESLint, which is slower and less common in editors |
| Linting           | **ESLint 10 + typescript-eslint** (strict, type-checked) | Biome: no type-aware rules such as `no-floating-promises`, which matter for an async, real-time code base                                                                                                                       |
| Module boundaries | **dependency-cruiser**                                   | `eslint-plugin-boundaries` covers part of it, but dependency-cruiser also finds cycles, checks package rules (`mineflayer` only in `body`/`gm`) and draws the module graph for the docs                                         |
| Dead code         | **knip**                                                 | Manual review; unused exports pile up quickly when five people refactor in parallel                                                                                                                                             |
| Git hooks         | **simple-git-hooks + lint-staged**                       | husky: same result with more setup                                                                                                                                                                                              |

### Tests: Vitest + scenario harness

- **Vitest** for T1/T2: runs TypeScript without configuration, watch mode, coverage reports. The
  80 % coverage target applies to pure logic (knowledge, coordination, personas, gateway), where
  it is meaningful; bodies are covered by scenarios instead.
- **Scenario harness** for T3/T4: these runs take minutes, are statistical and run on real
  servers, so they are a separate command (`sim`) and not part of the unit test runner.
- **Playwright** for one smoke test per dashboard (page loads, shows a recorded run).

## 7.3 Dependencies added to `package.json`

| Package                                                                                | Version                    | Task   |
| -------------------------------------------------------------------------------------- | -------------------------- | ------ |
| `typescript`, `tsx`                                                                    | 6.0, 4.23                  | P0     |
| `zod`                                                                                  | 4.6                        | P0     |
| `rcon-client`                                                                          | 5.0                        | P2     |
| `p-queue`                                                                              | 10.0                       | P3     |
| `better-sqlite3`                                                                       | 13.2                       | K4     |
| `mineflayer-pvp`, `mineflayer-armor-manager`, `mineflayer-auto-eat`, `mineflayer-tool` | 1.3.2, 2.0.1, 5.0.3, 1.2.0 | S2, S6 |
| `minecrafthawkeye`                                                                     | 1.3.9                      | S7     |
| `vitest`, `@vitest/coverage-v8`, `@playwright/test`                                    | 5.1, 5.1, 1.65             | P0, P9 |
| `prettier`, `eslint`, `typescript-eslint`                                              | 3.10, 10.16, 8.74          | P0     |
| `dependency-cruiser`, `knip`                                                           | 18.9, 6.52                 | P0     |
| `simple-git-hooks`, `lint-staged`                                                      | 2.14, 17.6                 | P0     |

Server side (not npm): Paper 1.21.4 and the Chunky plugin, downloaded by `scripts/` like the
current `server.jar`.
