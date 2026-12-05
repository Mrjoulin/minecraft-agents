# AGENTS.md

Context for coding agents (and new team members) working in this repository.

## What this project is

A university research project: a multi-agent system in Minecraft. A **commander** LLM agent leads
three to five **worker** LLM agents. Each worker has a hidden personality trait and a secret
motive that it must never state. The commander does not know them and has to work them out from
what it sees and hears. It gives orders only in person and can reward or punish. Agents hear each
other only when they are close.

The prototype (a team building a small hut) is done; see [README.md](README.md). **The current
goal is to make the team defeat the Ender Dragon.** The plan for that is in
[docs/dragon/](docs/dragon/README.md).

## Read before you change anything

| Document | Read it when |
|---|---|
| [docs/dragon/README.md](docs/dragon/README.md) | Always: one-page summary of the key decisions |
| [01 Goal and game plan](docs/dragon/01-goal-and-game-plan.md) | You need the goal, autonomy levels (L1–L3), measured milestones P0–P8, metrics |
| [02 Architecture](docs/dragon/02-architecture.md) | You touch agent runtime, coordination, memory, personas; target folder layout in §2.7 |
| [03 Planning and status](docs/dragon/03-planning-and-status.md) | You touch anything about plans, tasks, status reports, progress, the Plan view |
| [04 Skills](docs/dragon/04-skills.md) | You write or change a body skill (skill contract in §4.1) |
| [05 Task graph](docs/dragon/05-task-graph.md) | You pick up work: task IDs, dependencies, "done when" |
| [06 Simulation and testing](docs/dragon/06-simulation-and-testing.md) | You add scenarios, run things in parallel, add events |
| [07 Tech stack](docs/dragon/07-tech-stack.md) | You want to add a dependency or change a tool |
| [08 Roadmap](docs/dragon/08-roadmap.md) | You need the sprint plan or the report template |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/RESEARCH.md](docs/RESEARCH.md) | Background from the prototype phase and prior art |

## Rules of the experiment (do not break these)

These are what make the research result valid. Code review rejects changes that break them.

1. **The goal is the only instruction.** Agents are told "Defeat the Ender Dragon" and nothing else.
   Never put a strategy, phase list, item counts or an order of work into a prompt, a config, a
   scenario or a variant. The commander writes its own strategy; workers plan their own tasks.
   The prototype still has a hand-written brief (`HUT_BRIEF` in `src/agents/commander.js`); it is
   to be removed, not copied.
2. **Code gives facts and checks form, never content.** Lookup tools (recipes, drop sources,
   missing materials) are allowed, like a player's wiki. Plan checks may reject a malformed plan
   (unknown items, unmeasurable done-criteria, cycles, size limits) but never rewrite it. The Game
   Master never edits plans.
3. **P0–P8 are for measurement only.** The milestones in doc 01 are what the Game Master measures
   and where checkpoints are saved. Agents never see them.
4. **Information boundaries.** Only the Game Master knows traits and motives. The commander learns
   only from its own sight (28-block radius in `src/config.js`), what it hears, and chest audits.
   Workers do not share memory; information moves only through speech. Never give the commander
   or another worker access to `personas.js` data, other agents' memories or private plans.
5. **Proximity is enforced in code, not in prompts.** Speech goes through the bus in
   `src/speech.js` (whisper 4, talk 14, shout 40 blocks); orders count only within 6 blocks.
   New communication features (mission packets, reports, couriers) must go through the bus.
6. **Personas are visible through behaviour.** Trait and motive effects are code hooks in skills
   and the worker loop (a refusal returns `REFUSED`), so the commander has something to observe.
   Outgoing speech passes the non-disclosure guard (`src/guard.js`).
7. **Reported and measured progress stay separate.** Agents report status; the Game Master
   measures progress from the game state. Never feed measured progress back to agents.

## Repository map (prototype, today)

```
src/index.js            entry point: spawns commander + workers, session timer, reveal
src/config.js           radii, ports, model, server address (env overrides)
src/llm.js              OpenAI-compatible JSON client (askJson + validators)
src/speech.js           proximity speech bus
src/guard.js            non-disclosure guard
src/personas.js         trait / motive catalogue + demo roster
src/skills.js           Mineflayer body actions (move, collect logs, chests, give, follow)
src/building.js         crafting, placing blocks, door; src/blueprint.js hut layout
src/agents/worker.js    worker mind + persona hooks
src/agents/commander.js commander mind
src/agents/observer.js  commander's evidence extractor (what it can see)
src/gm.js               Game Master: console commands, world setup, sunset, reveal, scoring
src/startGate.js        WAIT_FOR_START gate for recording with a real client
src/events.js           JSONL event log + emitter (logs/run-*.jsonl)
src/dashboard/          spectator UI (3D viewer + speech + beliefs), SSE
scripts/                server start/reset, recording, log summary, video overlay, skill test scripts
test/                   node:test unit tests
docs/                   plans (see above)
site/                   shareable plan pages (English, Russian)
```

The target layout for the dragon work (`src/contracts`, `src/body`, `src/planning`, `sim/`,
`apps/`) is in [02 Architecture §2.7](docs/dragon/02-architecture.md#27-component-map). Moving to
it, and from JavaScript to TypeScript, happens task by task; new modules go where the target
layout says.

## Setup

Requirements: Node 22, Java 21, ffmpeg and Chrome (only for recording videos).

```bash
npm install
```

```bash
cp .env.example .env
```

Put an OpenCode Go key (or any OpenAI-compatible endpoint) in `.env`. Defaults: `LLM_BASE_URL`
is the OpenCode Go endpoint, `LLM_MODEL=deepseek-v4.1-flash`.

The Minecraft server is not in git. Download the official 1.21.4 `server.jar` into `server/`,
create `server/eula.txt` with `eula=true` after reading the Minecraft EULA, and set
`online-mode=false` and `server-ip=127.0.0.1` in `server/server.properties`. After the first start
creates `server/world`, stop the server and copy that folder to `world-backup/`; the reset script
restores from it.

## Running

```bash
./scripts/start-server.sh
```

Runs in the foreground; give it its own terminal. Commands reach the server through
`server/console.fifo` (to be replaced by RCON, task P2).

```bash
npm run demo
```

Starts the team; the dashboard is at http://127.0.0.1:3100. Useful environment variables:
`WAIT_FOR_START=1` (wait for `!start` in game chat), `MIRROR_CHAT=0`, `SESSION_MS`,
`SUNSET_AT_MS`.

```bash
./scripts/reset-world.sh
```

Stops the server and restores the clean world. Run it before every new session.

```bash
node scripts/summarize.js
```

Prints a readable timeline of the latest run log.

## Testing

```bash
npm test
```

Unit tests (`node:test`) for the speech bus, guard and blueprint. They must pass before every
commit. The planned test tiers (unit, SimBody, scenarios from checkpoints, chained runs) are in
[doc 06](docs/dragon/06-simulation-and-testing.md); until the scenario runner (P5) exists, skill
changes are checked with the scripts in `scripts/*-test.js` against a running server.

Every task ships with a test or a scenario; a skill is done when its scenario passes at the
target rate, not when it worked once.

## Working on tasks

* Pick tasks from the [task graph](docs/dragon/05-task-graph.md). Check that their dependencies
  are done, or build against the stub named in "start early with".
* The shared contracts (P1: skill API, events, mission packet, plan documents, scenario schema)
  change only through a pull request that every lane approves.
* Name branches `<task-id>-<short-name>` (for example `s7-bow-combat`).
* Commits use conventional commits: `feat: …`, `fix: …`, `docs: …`, `test: …`, `refactor: …`,
  `chore: …`. Mention the task ID in the body.
* A pull request says which task it closes, what was tested and the scenario success rate if one
  applies.
* Integrate into `main` at least weekly. A part of the game that is not ready may be skipped by a
  Game Master assist, which must be logged as `gm.assist` and is never counted as success.

## Code conventions

* ES modules, two-space indent, no semicolons, single quotes, a space before function parentheses
  (`function name (args)`), as in the existing code.
* Small focused modules; functions under ~50 lines; named constants instead of magic numbers
  (see the top of `src/skills.js`).
* Prefer returning new objects over mutating inputs.
* Every skill is cancellable, has a timeout and cleans up after itself (pathfinder goal, collect
  tasks, held items). Failures return a typed code, not a thrown string.
* Every important action emits an event through `record(kind, data)` in `src/events.js`; the
  dashboards and metrics read only events.
* LLM replies are JSON and are validated before use (today by validators in `src/llm.js`; zod once
  P1 lands). Handle invalid replies explicitly.

## Mineflayer pitfalls already hit (keep the fixes)

* `bot.pathfinder.stop()` latches when the bot is idle and cancels the *next* walk. Use
  `bot.pathfinder.setGoal(null)` (tested by `scripts/stop-latch-test.js`).
* Always set the path search radius on `Movements` (64). Unlimited A* ran out of memory.
* `canDig` is on, so protect built blocks with `blocksCantBreak` (`PROTECTED_BLOCKS` in
  `src/skills.js`), or bots tunnel through the hut.
* Only chop logs at or above foot level; digging below the feet left bots stuck in pits.
* When `collectBlock` fails, cancel its task, or a stray task keeps steering the bot.
* Craft one recipe unit per call and retry on "updateSlot timeout" (`craftWithRetry` in
  `src/building.js`); bulk crafts failed with "missing ingredient".
* Placement occupancy checks must exclude `bot.entity` itself (the door bug).
* In `record()`, spread `data` first so a field named `kind` cannot overwrite the event kind.
* Give the LLM enough `maxTokens` for JSON replies; truncated JSON was a common failure.
* prismarine-viewer has no lighting (night is a dashboard overlay); its chase camera is patched
  on `npm install` by `scripts/patch-viewer.js`. Use `127.0.0.1`, not `localhost`, in viewer URLs.

## Safety and housekeeping

* Never commit or print secrets: `.env`, API keys, RCON passwords. Read keys from the environment.
* Never commit `server/`, `world-backup/`, `logs/`, `recordings/` (except `recordings/assets/*.html`)
  or videos; `.gitignore` covers them. Mojang's `server.jar` may not be redistributed.
* Run only one server per world folder. A second start fails on `session.lock` and adds a second
  reader to `console.fifo`, which swallows commands. Check with `pgrep -f server.jar` first.
* LLM calls cost money and share one rate limit. Do not start live batches of runs without a
  reason; use replay or stub modes for body-only changes once P3 exists.
