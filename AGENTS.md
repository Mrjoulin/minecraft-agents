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

| Document                                                                           | Read it when                                                                                         |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [docs/dragon/README.md](docs/dragon/README.md)                                     | Always: one-page summary of the key decisions                                                        |
| [docs/STATUS.md](docs/STATUS.md)                                                   | Always: what exists, what is missing, the current plan                                               |
| [docs/CODE_GUIDELINES.md](docs/CODE_GUIDELINES.md)                                 | Always, before writing code: layout, module dependency rules, TypeScript, style, errors, enforcement |
| [01 Goal and game plan](docs/dragon/01-goal-and-game-plan.md)                      | You need the goal, autonomy levels (L1–L3), measured milestones M0–M8, metrics                       |
| [02 Architecture](docs/dragon/02-architecture.md)                                  | You touch agent runtime, coordination, memory, personas                                              |
| [03 Planning and status](docs/dragon/03-planning-and-status.md)                    | You touch anything about plans, tasks, status reports, progress, the Plan view                       |
| [04 Skills](docs/dragon/04-skills.md)                                              | You write or change a body skill (skill contract in §4.1)                                            |
| [05 Task graph](docs/dragon/05-task-graph.md)                                      | You pick up work: task IDs, dependencies, "done when"                                                |
| [06 Simulation and testing](docs/dragon/06-simulation-and-testing.md)              | You add scenarios, run things in parallel, add events                                                |
| [07 Tech stack](docs/dragon/07-tech-stack.md)                                      | You want to add a dependency or change a tool                                                        |
| [08 Roadmap](docs/dragon/08-roadmap.md)                                            | You need the sprint plan or the report template                                                      |
| [docs/team/](docs/team/README.md)                                                  | You were given a lane: your brief, the files you own, what to stub, how to merge                     |
| [09 Game mechanics](docs/dragon/09-game-mechanics.md)                              | You need a game fact (damage, chances, ranges) or a speedrun tactic; sources and how to look up more |
| [S0 spike report](docs/spikes/S0-report.md)                                        | You build a skill for the End, the Nether or the stronghold: what a bot was shown to do              |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/RESEARCH.md](docs/RESEARCH.md) | Background from the prototype phase and prior art                                                    |

## Rules of the experiment (do not break these)

These are what make the research result valid. Code review rejects changes that break them.

1. **The goal is the only instruction.** Agents are told "Defeat the Ender Dragon" and nothing else.
   Never put a strategy, phase list, item counts or an order of work into a prompt, a config, a
   scenario or a variant. The commander writes its own strategy; workers plan their own tasks.
   **One exception, decided 2026-12-08 (#172, #176):** the E4 `commanderBriefing` axis may hand the
   commander a hand-written route (`speedrun-route` in `sim/team/briefings.ts`) as given facts it may
   follow or ignore. That arm is an "informed" condition: it is reported in its own rows, compared
   with the baseline, and never counts toward the main results or the L1–L3 success rates. The
   baseline (`commanderBriefing: none`) and every other variant stay under the rule; workers never get
   the briefing; the briefing text changes only through a reviewed pull request, like a prompt.
   The prototype still has a hand-written brief (`HUT_BRIEF` in `src/agents/prompts/commander-prompts.ts`); it is
   to be removed, not copied.
2. **Code gives facts and checks form, never content.** Lookup tools (recipes, drop sources,
   missing materials) are allowed, like a player's wiki. Plan checks may reject a malformed plan
   (unknown items, unmeasurable done-criteria, cycles, size limits) but never rewrite it. The Game
   Master never edits plans.
3. **M0–M8 are for measurement only.** The milestones in doc 01 are what the Game Master measures
   and where checkpoints are saved. Agents never see them.
4. **Information boundaries.** Only the Game Master knows traits and motives. The commander learns
   only from its own sight (28-block radius in `src/config/load-config.ts`), what it hears, and chest audits.
   Workers do not share memory; information moves only through speech. Never give the commander
   or another worker access to `personas.js` data, other agents' memories or private plans.
   Deduction is purely inductive: the commander is never told which traits and motives exist and
   describes workers in its own words. Personas are a secondary layer (mostly for entertainment);
   deduction accuracy is reported, never optimised, and must not decide whether the team can win.
5. **Proximity is enforced in code, not in prompts.** Speech goes through the bus in
   `src/coordination/speech-bus.ts` (whisper 4, talk 14, shout 40 blocks); orders count only within 6 blocks.
   New communication features (mission packets, reports, couriers) must go through the bus.
6. **Personas are visible through behaviour.** Trait and motive effects are code hooks in skills
   and the worker loop (a refusal returns `REFUSED`), so the commander has something to observe.
   Outgoing speech passes the non-disclosure guard (`src/personas/guard.ts`). Persona effects are
   in `src/personas/hooks.ts` and are injected into workers.
7. **Reported and measured progress stay separate.** Agents report status; the Game Master
   measures progress from the game state. Never feed measured progress back to agents.

## Repository map

```
src/runtime/       clock, timeouts, error messages, positions (shared by all)
src/config/        the only place that reads the environment (zod-validated AppConfig)
src/contracts/     shared types and schemas: Body API, events, personas, speech, LLM replies
src/telemetry/     run log: record(kind, data) → logs/run-*.jsonl + live subscribers; readEvents
src/llm/           OpenAI-compatible JSON client (askJson with a parse function per reply schema)
src/knowledge/     game facts (items, animals, night) and the demo hut blueprint
src/coordination/  proximity speech bus
src/personas/      trait/motive catalogue, behaviour hooks, non-disclosure guard (ground truth)
src/body/          Mineflayer: connection and skills, assembled into the Body interface
src/agents/        worker/, commander/ (incl. observer), prompts/
src/gm/            Game Master: server console, world setup, announcements, start gate, scoring, roster
src/cli/           entry points: demo, summarize, record, title-card, render-overlay, patch-viewer
apps/dashboard/    spectator UI (3D viewer + speech + beliefs), SSE
sim/runner/        scenario runner: one run, checkpoints (P5); sim/scenarios/, sim/worlds/, sim/kits.ts
sim/checks/        manual checks against a running server (build, door, deposit, stop latch, probes)
sim/chains/        chained runs L2/L3 over the measured milestones M0-M8 (E3)
sim/spikes/        S0 experiments (dragon damage, crystals, eyes, portals, bartering, beds)
scripts/           shell only: start/reset/configure server, wiki lookup, video composition
docs/              plans and rules (see above)
site/              shareable plan pages (English, Russian)
```

Modules are imported only through their `index.ts`, and which module may import which is fixed in
[CODE_GUIDELINES.md §3](docs/CODE_GUIDELINES.md#3-dependency-rules); `npm run lint:deps` checks it.
Later modules (`planning`, `memory`, `sim/runner`, `apps/mission-control`…) go where
[§2](docs/CODE_GUIDELINES.md#2-repository-layout) says.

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

**Optional: Paper for scenario runs.** Vanilla stays the default. To run scenarios on Paper (faster
tick loop, separate dimension folders), run `./scripts/get-paper.sh` yourself: it downloads the latest
stable Paper 1.21.4 build from the PaperMC downloads API into `server/paper.jar` and checks its SHA-256
(`--prime-cache` also runs Paper's patcher once, so runs can share its `cache/`, `libraries/` and
`versions/` instead of downloading Mojang's jar every time). Then pick it with `MC_SERVER_FLAVOUR=paper`
or `npm run sim -- run <scenario> --flavour paper` (`MC_SERVER_JAR` points at another jar). Paper migrates
a vanilla world on its first start: start Paper once on a copy of the template with nobody online, then
save its three folders (`world`, `world_nether`, `world_the_end`) as the Paper template and name it in
the world manifest's `paperFolder` (`local.json` uses `world-backup-paper`; see
[doc 06 §6.4](docs/dragon/06-simulation-and-testing.md#paper-test-profile)). **Paper is not for the End
fight**: on Paper 1.21.4 (build 232) bed explosions hurt players as on vanilla but do not hurt the dragon
([S0 report](docs/spikes/S0-report.md)), so the runner refuses `phase:m8` scenarios on Paper.

## Running

```bash
./scripts/start-server.sh
```

Runs in the foreground; give it its own terminal. The Game Master sends commands over RCON when
`RCON_PASSWORD` is set (run `./scripts/configure-server.sh` once, then restart the server); RCON
returns replies, which `/locate` and `/data get` need. Without a password it falls back to
`server/console.fifo`, which cannot return replies. `npx tsx sim/checks/rcon-check.ts` tests RCON.

```bash
npm run demo
```

Starts the team; the dashboard is at http://127.0.0.1:3100. Useful environment variables:
`WAIT_FOR_START=1` (wait for `!start` in game chat), `MIRROR_CHAT=0`, `SESSION_MS`,
`SUNSET_AT_MS`.

```bash
npm run sim -- run craft-planks
```

Runs one scenario (id from `sim/scenarios/**` or a file path) on its own server in `runs/<id>/`
(game port 25600, RCON 25601, so it never clashes with the normal server). Writes `events.jsonl`
and `result.json`; exit code 0 only on `passed`. Flags: `--port`, `--rcon-port`, `--variant`, `--seed`, `--keep-server` (keep the
world clone), `--flavour vanilla|paper`, `--checkpoint-at-end` (save `checkpoints/<id>/`), `--llm stub|replay|record|live` (a team run records its LLM replies to `llm-cassette.jsonl` in its run folder; replay one with `--llm replay --cassette <file>`). Drop `{"kind":"stop"|"checkpoint",
"at":"<iso time>"}` into `runs/<id>/requests/` to stop a run or save a checkpoint during it.

```bash
npm run sim -- batch craft-planks --seeds 6 --parallel 6
```

Runs scenarios × variants × worlds × seeds in parallel, each on its own server and ports (26000–26999; `--port-range 27000-27099` moves them). Pick
scenarios by id or path, `--suite smoke` (tag `suite:smoke`) or `--tag phase:m5`; `--variant a,b` (names from
`sim/variants.ts`), `--seeds n` (1..n), `--parallel n` (default: one per 2.5 GB free memory, at most the CPU
count), `--retries n` (server start-up failures only, default 1), `--flavour vanilla|paper`, `--worlds a,b|pool:good|pool:control`
(run in these world templates instead of each scenario's own; see below). Writes `runs/batch-<time>/batch.json`
(job list, run ids, statuses, server memory); Ctrl-C stops every job and server, a second Ctrl-C kills them.
Exit code 0 only when every job passed.

`--seeds` only labels repeat runs; it never changes the world. `--worlds` does: it takes world ids from
`sim/worlds/` or a tag (`pool:good` = the screened pool, `pool:control` = the two unfiltered worlds
`seed-42` and `seed-777`) and makes one job per world. A scenario runs in another world only if that world
has every place its agents start at (`camp`, `forest`, `nether-entry`, `end-arrival`, ...) and it is not
tagged `world:fixed` (scenarios that hard-code coordinates of `local`); otherwise the whole batch is refused
with the reason for each combination, or with `--skip-unfit` those combinations are left out. A single run takes
`npm run sim -- run <scenario> --world <id>`. `result.json` and `batch.json` record the world id and its
Minecraft seed. Choosing the map is test setup only: agents never see seeds, coordinates or the pool.

**Demo runs.** `npm run sim -- run <scenario> --world <id> --demo [--public-host <ip>] [--view-distance <n>]`
is an assisted run that colleagues watch. `--demo` sends `difficulty easy`, `keepInventory true`, a fixed
daytime (`doDaylightCycle false`, `time set 6000`), `doImmediateRespawn true` and `doInsomnia false` after the
scenario's own setup, and records one `gm.assist`, so the run is never counted as a success (`result.json`
shows `assists: 1`); agents are told nothing. Anyone who joins and is not on the team is put into spectator
mode and teleported to the first team member (`spectator.joined` event). `--public-host` sets `server-ip` (bots
and RCON then connect to that host; `0.0.0.0` listens everywhere), `--view-distance` sets `view-distance`
(2 to 32), `--ops a,b` makes those watchers operators on joining (permission level 2: `/tp` and `/gamemode`,
not `/stop`). Speech is mirrored to the game chat. The flags work for `run` and `npm run chain`. Implementation: `sim/runner/demo.ts`, `sim/runner/spectators.ts`.

```bash
npx tsx src/cli/worlds.ts build-missing
```

Builds every `sim/worlds/*.json` whose world folder is not on this machine (`worlds/` is not in git; the
nightly runner calls it too). Other commands: `build <id> --seed <n>` makes one template; `screen <seed...>`
(or `--candidates`) generates seeds on throwaway servers and prints one JSON line per seed (spawn, distances to
village, stronghold, fortress, bastion, ruined portal; pass or fail against `SCREEN_LIMITS`); see
[sim/worlds/README.md](sim/worlds/README.md).

```bash
npm run sim -- report runs/batch-<time> --by variant
```

Prints the metrics of doc 01 §1.5 per cell (`--by variant|scenario|world`, or combined with `+`, such as `variant+world`): success rate with its 95 %
Wilson interval (a cell under 10 runs is marked "too few"; a run with a Game Master assist is never a success),
milestone times, idle share, parallelism, deaths, LLM calls/tokens/p95 latency, plan revisions, plan quality,
report accuracy and recovery time. Metrics a run has no data for print as "—"; `--json` gives the raw numbers.

```bash
./scripts/reset-world.sh
```

Stops the server and restores the clean world. Run it before every new session.

```bash
npm run summarize
```

Prints a readable timeline of the latest run log.

```bash
npm run mission-control
```

Mission Control: one page with every run in `runs/` (http://127.0.0.1:3200, `MISSION_CONTROL_PORT`). It
tails each `events.jsonl`, reads `result.json`, and its Stop and Checkpoint buttons drop a file into
`runs/<id>/requests/`. `npm run mission-control -- --demo` shows seven fake runs, no Minecraft needed. Each run's **Plan** link opens the
Plan view (`apps/plan-view/`, `/plan/<runId>`): strategy versions with diffs, task board (reported / measured /
believed), worker plans, timeline and a replay slider; the demo run `demo-plan-story-7` has a full scripted story.

## Testing

```bash
npm run check
```

Runs everything CI runs: Prettier, ESLint, dependency rules, `tsc`, knip and the Vitest unit tests
with coverage (≥ 80 % lines for the pure-logic modules). It must pass before every push; the git
hooks run Prettier and ESLint on each commit and the type check and tests before each push.
`npm test` runs only the unit tests; `npm run test:watch` keeps them running.

GitHub Actions runs `npm run check` on every push to `main` and every pull request
(`.github/workflows/ci.yml`). The nightly workflow (`nightly.yml`) runs the `smoke` scenario suite
with `npm run sim -- batch` on a self-hosted runner labelled `minecraft`, which needs Java 21 and
`MINECRAFT_HOME` pointing at a folder with `server/` and `world-backup/`; it can also be started by
hand from the Actions tab.

Unit tests sit next to the code (`*.test.ts`). The planned test tiers (unit, SimBody, scenarios
from checkpoints, chained runs) are in [doc 06](docs/dragon/06-simulation-and-testing.md); until
the scenario runner (P5) exists, skill changes are checked against a running server with the
scripts in `sim/checks/` (for example `npx tsx sim/checks/door-check.ts`).

Every task ships with a test or a scenario; a skill is done when its scenario passes at the
target rate, not when it worked once.

## Working on tasks

- Task IDs start with the lane letter (P, K, S, A, E); game milestones are M0–M8. P0 (structure
  and tooling) comes before everything else.
- Pick tasks from the [task graph](docs/dragon/05-task-graph.md). Check that their dependencies
  are done, or build against the stub named in "start early with".
- Five people work in five lanes at once; each lane has a brief in [docs/team/](docs/team/README.md)
  with its tasks in order and the folders it owns. Change another lane's folder only through a PR
  its owner reviews.
- The shared contracts (P1: skill API, events, mission packet, plan documents, scenario schema)
  change only through a pull request that every lane approves.
- Name branches `<task-id>-<short-name>` (for example `s7-bow-combat`).
- Commits use conventional commits: `feat: …`, `fix: …`, `docs: …`, `test: …`, `refactor: …`,
  `chore: …`. Mention the task ID in the body.
- A pull request says which task it closes, what was tested and the scenario success rate if one
  applies, and passes the checklist in [CODE_GUIDELINES.md §12](docs/CODE_GUIDELINES.md#12-pull-request-checklist).
- Integrate into `main` at least weekly. A part of the game that is not ready may be skipped by a
  Game Master assist, which must be logged as `gm.assist` and is never counted as success.

## Code conventions

The full rules are in [docs/CODE_GUIDELINES.md](docs/CODE_GUIDELINES.md); tools enforce most of
them (`npm run check`). The ones that matter most:

- **Modules by domain** under `src/`, `sim/`, `apps/`; import other modules only through their
  `index.ts`; follow the dependency table (for example, `agents` never imports `body`, `personas`
  or `gm`; only `body` and `gm` import `mineflayer`).
- **TypeScript 6.0, strict**, no `any`; types of external data come from zod schemas; validate
  everything that enters the process (LLM replies, env, scenario files, RCON output, HTTP).
- **No global state**: components are created by `create…` factories that receive their
  dependencies, clock and randomness; nothing is stored at module level except constants.
- **Pure core, thin edges**: decisions are pure functions; Mineflayer, RCON, LLM, files and time
  sit in small adapters.
- **Small units**: files ≤ 300 lines (400 hard), functions ≤ 50 lines, nesting ≤ 3, named
  constants instead of magic numbers, kebab-case file names.
- **Errors**: expected failures are typed result values; never `.catch(() => {})`; every I/O wait
  has a timeout and takes an `AbortSignal`; components with resources have `close()`.
- **Only `src/config/` reads `process.env`; only `cli/` and `sim/runner` print**; everything else
  emits events through telemetry.
- **Prompts** live in `src/agents/prompts/` with a reply schema each, and never contain strategy.
- Formatting is Prettier's (`semi: false`, `singleQuote: true`, `printWidth: 110`); do not format
  by hand.

## Looking up game mechanics

Do not guess how Minecraft works; check it, then prove it with a spike before building a skill on
it. The target is **Java 1.21.4**.

1. **Minecraft Wiki MCP** (`minecraft-wiki` in `.mcp.json`; approve it when your client asks).
   Search a page, list its sections, read one section. It drops numbers that sit inside wiki
   templates (health, damage, chances come back empty), so use it for text only.
2. **Raw wikitext for numbers:** `scripts/wiki.sh "Ender Dragon" | grep -i perch` (`{{hp|50}}`,
   `{{frac|10|459}}` are the values).
3. **Check the version.** The wiki describes the newest release. Read the page's history rows for
   changes after 1.21.4 (example: bartering odds are out of 459 in 1.21.4, 469 from 1.21.6).
4. **Fandom wiki** (minecraft.fandom.com) is a second opinion, but it shows a bot check to scripts
   and to the built-in browser; do not try to get around it.
5. **Speedrun guides** tell you what works fast in practice; they are not rules.
6. **Write what you learn** into [09 Game mechanics](docs/dragon/09-game-mechanics.md) with its
   source, and spike results into the S0 report (or a new report for later spikes).

Facts are for building and testing. None of them may go into an agent prompt as advice (rule 1);
agents get facts only through lookup tools.

Facts that already shaped the plan:

- Dragon: 200 health; every part except the head takes `damage / 4 + 1`; arrows do nothing while it
  perches; it leaves the perch after 50 damage there; crystals heal it 1 HP per 0.5 s.
- Explosions: `damage = 7 × power × (impact² + impact) + 1`, `impact = (1 − distance / (2 × power))
× exposure`. A bed is power 5: our bot took 33 damage at 3 blocks, so beds kill careless users.
  Against the dragon the blast must reach the head (speedrunners pop 4–7 beds as it lands).
- Eyes of ender break 20 % of the time and point at the stronghold's staircase chunk; the nearest
  strongholds are 1,280–2,816 blocks from 0, 0.
- Bartering works for our bot (toss or use the ingot); ~15 gold per pearl in 1.21.4. Only adult
  piglins barter, and only on Easy or harder.
- **Peaceful breaks the run:** no blazes, no endermen, no bartering, no explosion damage. The test
  world is Peaceful; scenarios must set Normal.

## Mineflayer pitfalls already hit (keep the fixes)

- `bot.pathfinder.stop()` latches when the bot is idle and cancels the _next_ walk. Use
  `bot.pathfinder.setGoal(null)` (shown by `sim/checks/stop-latch-check.ts`).
- Always set the path search radius on `Movements` (64). Unlimited A* ran out of memory.
- `canDig` is on, so protect built blocks with `blocksCantBreak` (`PROTECTED_BLOCKS` in
  `src/body/connection.ts`), or bots tunnel through the hut.
- Only chop logs at or above foot level; digging below the feet left bots stuck in pits.
- When `collectBlock` fails, cancel its task, or a stray task keeps steering the bot.
- Craft one recipe unit per call and retry on "updateSlot timeout" (`craftWithRetry` in
  `src/body/crafting.ts`); bulk crafts failed with "missing ingredient".
- In the 2×2 inventory grid, `bot.craft` races the server: it clicks the result slot before the
  server has filled it, so back-to-back crafts lost logs or made the wrong item (`craft-planks`
  passed 6 of 12). `craftInInventory` (`src/body/inventory-craft.ts`) waits for the server at each
  step; use it for crafts without a table.
- Placement occupancy checks must exclude `bot.entity` itself (the door bug).
- On Java 1.21.4, door placement can return while the bot's block cache still lacks the upper half.
  Verify both halves over RCON in live checks, or wait for the upper block update before checking.
- Mineflayer sets `bot.username` during login. Use the configured name for `Body.name` and
  telemetry created before login.
- In `record()`, spread `data` first so a field named `kind` cannot overwrite the event kind
  (`src/telemetry/run-log.ts`).
- Give the LLM enough `maxTokens` for JSON replies; truncated JSON was a common failure.
- Explosion and difficulty checks: read health over RCON (`data get entity <bot> Health`); the
  first bed spike saw no change in `bot.health` and we never found out why. Set `difficulty normal`
  and `gamemode survival` explicitly.
- minecrafthawkeye is CommonJS with `exports.default`; under ESM the plugin is `module.default`.
- A bot that tosses an item and stays close picks it up again; step back after `bot.toss`.
- On Paper the bot's own position can lag the server's after a teleport. Place blocks for a bot at
  the position read over RCON (`data get entity <bot> Pos`) and wait until the bot sees them
  (`sim/spikes/bed-damage.ts`); placing them relative to `execute at <bot>` and looking relative to
  `bot.entity.position` missed on Paper.
- prismarine-viewer has no lighting (night is a dashboard overlay); its chase camera is patched
  on `npm install` by `src/cli/patch-viewer.ts`. Use `127.0.0.1`, not `localhost`, in viewer URLs.

## Safety and housekeeping

- Never commit or print secrets: `.env`, API keys, RCON passwords. Read keys from the environment.
- Never commit `server/`, `world-backup/`, `logs/`, `recordings/` (except `recordings/assets/*.html`)
  or videos; `.gitignore` covers them. Mojang's `server.jar` may not be redistributed.
- Run only one server per world folder. A second start fails on `session.lock` and adds a second
  reader to `console.fifo`, which swallows commands. Check with `pgrep -f server.jar` first.
- LLM calls cost money and share one rate limit. Do not start live batches of runs without a
  reason; use replay or stub modes for body-only changes once P3 exists.
