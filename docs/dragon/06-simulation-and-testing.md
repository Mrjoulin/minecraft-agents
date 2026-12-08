# 6. Simulation and testing

## 6.1 The problem

Today a test means: reset the world, start the server, start all bots, wait for the whole
scenario, read the log. That costs 5–10 minutes per attempt, runs one attempt at a time, and
always starts from the beginning. For a dragon run that would mean hours to test a change to the
End fight. We need to:

1. start at any point of the game (a checkpoint) instead of from an empty world;
2. test most logic without Minecraft at all;
3. run many attempts at once and see them all live;
4. compare variants with numbers, not impressions.

## 6.2 Four tiers of tests

| Tier        | What runs                                                                                                         | Minecraft? | LLM                  | Time per run | When                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------------------- | ---------- | -------------------- | ------------ | ----------------------------------------------------------- |
| T1 Unit     | Pure logic: fact tools, plan checks and progress measurement, mission protocol, speech bus, guard, belief scoring | No         | None or stub         | ms           | Every save / every push                                     |
| T2 SimBody  | Worker and commander minds against the fast abstract simulator (P8)                                               | No         | Stub, replay or live | seconds      | Every push (stub/replay), on demand (live)                  |
| T3 Scenario | Real server + real bots from a checkpoint: a team milestone, one worker task, or one skill                        | Yes        | Replay or live       | 1–20 min     | Per pull request (smoke set), nightly (full set), on demand |
| T4 Chain    | Milestones back to back (L2) or a full run (L3)                                                                   | Yes        | Live                 | 1–4 h        | Nightly / weekly                                            |

Most iterations happen in T1–T2 for mind logic and in T3 for skills. T4 is for measuring, not for
debugging.

### SimBody (T2)

SimBody implements the same skill API as the real body (see
[04-skills.md](04-skills.md#41-skill-contract)) but over an abstract world state: an inventory,
a position graph of named places (camp, iron vein, fortress…), a clock. Each skill call advances
the clock by a duration and succeeds with a probability, both taken from real T3 runs (the
`skill.end` events give us the distributions). Persona hooks and the speech bus run unchanged.

Skill names and argument shapes are the real skills' (the zod schemas in `src/body/skills/`; the real
schema wins when the two differ). Where a real skill takes something SimBody has no model for, SimBody
accepts the same shape and maps it: a position falls into the named place it is near (`go_to`, chest
positions), an entity id stands for a mob kind at the place (`look().entities` lists the ids). Skills
that no real branch has yet keep provisional shapes (`n` for counts) until their lane lands them.

It is not a Minecraft simulator; it cannot tell whether a pathfinder fix works. It answers the
questions the minds are responsible for: does the commander's strategy cover everything the
dragon needs, does it assign the nyctophobe to the surface, does it revise the strategy when a task
fails, does a worker re-plan after `NO_TOOL`, does the team ever deadlock waiting for a meeting.
The body costs almost nothing in SimBody, so the time per run is the LLM's time: a whole game is a
few minutes with a cheap live model and seconds in replay. The stub LLM (scripted answers) is
used only to test the runtime and protocol code, since it cannot test planning.

**Where it is and how to use it** (`sim/simbody/`, task P8). `createSimWorld({ seed, agents, record? })`
makes one simulated game. Each agent mind gets `world.bodyFor(name)`: `call(skill, args, signal?)`,
`estimate(skill, args)` and `look()` (its own place, items and health only). Agents run as ordinary
async functions at the same time; `await world.runUntilIdle()` jumps the simulated clock from one
skill completion to the next, so a whole game takes milliseconds of wall time. The same seed and the
same calls give the same game. Every call records `skill.start` / `skill.end` through `record`, and
`world.measure()` (Game Master side, not part of the body handle) records `milestone` events for M0–M8.
Durations and success rates are a table of estimates (`DEFAULT_TIMINGS`); `timingsFromEvents(events)`
derives the real ones from `skill.end` events of T3 runs. Skills that need a place (mining, hunting)
check the features of the place the agent stands in; `explore` discovers named places; portals, eyes of
ender, the End portal frames, the crystals and the dragon are modelled with the numbers of
[09 Game mechanics](09-game-mechanics.md). A scripted three-agent team (a test fixture, never shown to
agents) plays M0–M8 in about 30 ms.

## 6.3 Scenarios and checkpoints (T3)

A scenario is a TypeScript module validated by a zod schema (task P5). There are three kinds,
and none of them hands the team a plan:

| Kind                  | What the agents are told                                                                   | What it tests                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| **Milestone** (team)  | The usual goal, "defeat the Ender Dragon", from a later start (a checkpoint)               | Whether the team works out what to do next and gets there                      |
| **Task** (one worker) | A mission packet from a scripted commander, for example "bring 7 blaze rods to the portal" | The worker's own planning, re-planning and status reports on top of the skills |
| **Skill** (no LLM)    | Nothing; the test calls a skill directly                                                   | The skill itself                                                               |

A milestone scenario:

```ts
export default defineScenario({
  id: 'nether-ingredients',
  kind: 'milestone',
  world: 'seed-fortress-01', // template in sim/worlds/, with named places
  start: { checkpoint: 'nether-entry' }, // or a synthetic start: positions + kits
  goal: 'Defeat the Ender Dragon', // always the same sentence for team scenarios
  team: { commander: 'Commander', workers: 3, personas: 'random' },
  measure: ['blaze_rods_7', 'ender_pearls_12'], // Game Master milestones, never shown to agents
  success: ({ reached }) => reached('blaze_rods_7') && reached('ender_pearls_12'),
  fail: ({ team }) => team.deaths >= 10, // see "Deaths" below
  timeout: { gameMinutes: 40 },
  llm: 'live',
})
```

The team decides by itself whether to hunt blazes, barter, or do both at once. The Game Master
only watches whether the measured milestones are reached.

In a scenario run the runner's measurer (`sim/runner/measurer.ts`, logic in `src/gm/measure/`) polls the
true game state over RCON and records each milestone of `measure` once, with its game time. It reads only
what the still-pending milestones need: inventories (`data get entity`), dimensions, advancements
(`enter_the_nether`, `enter_the_end`, `kill_dragon`), per-agent placed-block counters (scoreboard
`minecraft.used`, created at the first poll, so only blocks placed after it count) and the End crystals
(only while an agent is in the End). Counted items include what they were crafted into (powder and eyes
count as rods, eyes as pearls), so a milestone does not fall away between two polls. Not read yet: chest
contents, and whether a stronghold portal's frames are filled (the milestone holds once an agent is in the
End or has been there).
**Deaths.** In Minecraft a death is a respawn, not the end of a run, so team milestone scenarios
(`milestoneScenario` in `sim/suite/milestone-scenario.ts`) count deaths as a metric and fail only
past a budget: the run fails when the team's total deaths reach `DEATHS_THAT_FAIL` (10). One agent
dying again and again therefore costs time and shows in `deaths/run` of `npm run sim -- report`, but
does not end the run by itself (a first live run lost 35 minutes to four commander deaths under the
old limit of four). Each `death` event carries the likely cause the body saw, such as
`skeleton shot from 14 blocks`, `zombie at 1 blocks`, `lava`, `drowning`, `fall of 7 blocks` or
`starvation`; `unknown` is recorded only when no body reported one. Skill scenarios keep the stricter
default: any death fails them.

Kits (`sim/kits.ts`) are named inventories ("iron age", "nether fighter", "End team"). Places come
from the world template manifest, which is generated once per seed with `/locate` (see "The world pool" below).

Two ways to start a scenario:

- **Synthetic start.** Clone the template world, teleport the bots, give kits, run setup commands.
  Fast and repeatable; good for skill tests.
- **Checkpoint start.** Restore a real end state of an earlier phase: world, inventories, chests,
  agent memories and mission queues. Needed for chained runs (L2) and for realistic tests of the
  commander, which depends on what happened before.

### The world pool

One hand-made world (`local`, the `world-backup` folder) is too narrow a base for results: a team that
beats it may only have learned its terrain. `sim/worlds/` therefore also holds a **pool** of generated
templates, and a batch can run across them (`--worlds pool:good`, table in
[sim/worlds/README.md](../../sim/worlds/README.md)).

- **What a pool world is.** A seed (Minecraft seeds are 64-bit, kept as decimal text) whose generated
  world was **screened**: spawn on dry land, a village within 200 blocks of spawn, the stronghold within
  2,000, a fortress and a bastion each within 350 Nether blocks of the Nether point under spawn
  (`SCREEN_LIMITS` in `sim/worlds/screen-score.ts`). The first limits (1,500 and 300) passed 1 of 44 candidate
  seeds and none of 240 random ones, so they were relaxed; 14 of 285 screened seeds pass the current ones. The
  pool is `pool-1` to `pool-11`; the two older generated worlds, `seed-42` and `seed-777`, are unfiltered
  **controls** (`pool:control`): they show whether a result depends on a good map.
- **What every pool world records.** The start places of the milestone scenarios: `camp` (= `spawn`),
  `forest` (a dry spot with trunks, found by a surface scan, never a bare biome point), `nether-entry`
  (a standable floor in the Nether column under spawn / 8) and `end-arrival` (the obsidian platform,
  placed by the builder because a fresh End has none until someone arrives), plus `stronghold`,
  `village`, `fortress`, `bastion` and the distances from spawn.
- **Fit check.** A scenario runs in a world only if the world has every place its agents start at and
  the scenario is not tagged `world:fixed` (it hard-codes `local` coordinates); a batch with a combination
  that does not fit is refused before any server starts.
- **Reading results.** `result.json` and `batch.json` carry `world` and `worldSeed`; `npm run sim -- report
<batch> --by world` (or `variant+world`) gives the success rate per world. A rate that varies much between
  worlds says the result depends on the map; the control worlds say whether the pool is easier than a plain seed.
- **Rule 1 of the experiment still holds.** The map is test setup: agents are never shown a seed, a
  coordinate or the pool, and prompts never mention them.

### Capturing and restoring a checkpoint

When a measured milestone is reached (or on demand from Mission Control) the runner:

1. sends `save-off` and `save-all flush` over RCON;
2. copies the world folders (Paper keeps `world`, `world_nether` and `world_the_end` separately;
   player inventories live in `world/playerdata/`, and offline-mode UUIDs are derived from the
   player name, so they restore with the world);
3. copies each agent's memory database and serialises its current plans (strategy, tasks, step
   plans), beliefs and mission queue to JSON, so restored agents continue their own plan;
4. sends `save-on` and writes `checkpoint.json` (milestone, time, team inventory summary, source run).

Restoring is the reverse, plus a clone of the folders instead of a copy: `cp -c` on macOS (APFS)
and `cp --reflink=auto` on Linux (btrfs/XFS) make a 300 MB world clone take well under a second.

## 6.4 Making runs faster

| Technique                     | Effect                                                                                     | Caveat                                                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Start from checkpoints        | Skips everything before the milestone under test; the biggest win                          | Checkpoints must be refreshed when skills change what a phase produces                                             |
| Pre-generated worlds (Chunky) | No chunk generation during runs; steady TPS                                                | Templates take disk space (≈ 200–500 MB each), kept outside git                                                    |
| Lean server profile           | `view-distance 6`, `simulation-distance 6`, no spawn protection, Paper                     | Mobs farther than 6 chunks do not exist; fine for our tests                                                        |
| Game rules per scenario       | `doDaylightCycle`, `doWeatherCycle`, `doInsomnia`, `doMobSpawning` off when not under test | Nights and mobs must stay on in survival scenarios                                                                 |
| `/tick sprint <ticks>`        | Fast-forwards the server: smelting, crop growth, night                                     | Only while bots stand still: Mineflayer runs its physics on a 50 ms timer, so bots do not speed up with the server |
| LLM replay                    | Removes LLM latency and cost when only the body changed                                    | Replay breaks as soon as prompts or observations change; falls back to live                                        |
| Game Master assists           | Skip a part of the game that is not under test ("give 7 blaze rods")                       | Logged as `gm.assist`; never counted as success                                                                    |

### Paper test profile

Vanilla is the default server; `MC_SERVER_FLAVOUR=paper` or `--flavour paper` switches a run or batch
to Paper (`scripts/get-paper.sh` fetches the jar; see AGENTS.md, Setup). What the runner does for Paper
(`sim/runner/paper-config.ts`, `world-layout.ts`, `paper-cache.ts`):

- **Worlds.** A world source is the path of the main folder; its Paper companions sit beside it with
  `_nether` and `_the_end` appended (`world-backup`, `world-backup_nether`, `world-backup_the_end`; a
  checkpoint holds `world`, `world_nether`, `world_the_end`). All three are cloned into the run's
  `world`, `world_nether`, `world_the_end` and captured into checkpoints; a missing nether or end
  folder is skipped. A vanilla template (one `world` with `DIM-1` and `DIM1`) also starts on Paper,
  which migrates it on that first start, but it pays the migration every run. Convert once: start
  Paper on a copy of the template with no players, stop it, and save the three folders as the Paper
  template; a world manifest names it in `paperFolder` (`sim/worlds/local.json` uses
  `world-backup-paper`), and Paper runs start from it.
- **Config written per run** (four small commented files; only keys that differ from Paper's defaults,
  or that are pinned so a Paper update cannot change a test): vanilla explosions, redstone, global mob
  cap (`per-player-mob-spawns: false`) and entity collisions; entities stay active and tracked across
  the simulation distance (Spigot's activation and tracking ranges would freeze or hide far mobs and
  the dragon from bots); item and XP merging as in vanilla; no join throttle for four to six bots from
  one address; no restart on crash; timings off; two chunk worker threads so parallel servers do not
  oversubscribe the machine. `view-distance` and `simulation-distance` stay 6 in `server.properties`.
- **Launcher cache.** Paper's launcher downloads and patches Mojang's jar into `cache/`, `libraries/`
  and `versions/` of the folder it starts in. Runs link those folders from `server/` (made by
  `get-paper.sh --prime-cache` or by starting Paper once there) so no run downloads anything.
- **Start time.** Each run records the time from spawning the server to its "Done" line (`serverStartMs`
  in the run's `gm` event, the run report and `batch.json`; a column in the batch table). Target for a
  template world: under 15 s.
  Measured with `craft-planks` on 2026-12-07: Paper 5.4–6.6 s from its template (8.2 s when it still
  migrated the vanilla template), vanilla 3.8–4.0 s.
- **Not for the End fight.** On Paper, bed explosions do not hurt the dragon (S0 report, "Bed damage on
  Paper"), so `phase:m8` scenarios refuse to run on Paper.

## 6.5 Running many simulations at once

### One server per run (default)

The orchestrator (P6) takes a queue of `(scenario, variant, seed)` jobs and for each job:

1. allocates a free game port, RCON port and dashboard port;
2. clones the template or checkpoint into `runs/<id>/world`;
3. starts a Paper server with that folder;
4. starts the agent process (all bots of one run in one Node process);
5. collects `events.jsonl`, `result.json`, the checkpoint (if any) and the server log into `runs/<id>/`;
6. kills both processes and frees the ports.

Approximate resources per run, estimated from the prototype (vanilla server, 4 bots); P6 measures
the real numbers for Paper:

| Part                                         | Memory     | CPU               |
| -------------------------------------------- | ---------- | ----------------- |
| Paper server, view distance 6, pre-generated | 1.0–1.5 GB | 1 core under load |
| Node process with 4 bots + pathfinding       | 0.4–0.6 GB | 0.5–1 core        |

So a 16 GB laptop runs about 4 jobs at once, a 32 GB machine 8–10, a 64 GB lab server about 20.
The LLM is the other limit: the orchestrator has a global request budget per minute that matches
the OpenCode Go plan's rate limit, and jobs wait for tokens rather than failing.

### Arena mode (cheap, for overworld skill tests)

Several scenarios share one server and are placed 10,000 blocks apart. Proximity speech and
sight radii guarantee they cannot interact. One JVM then serves 4–8 small skill tests. It only
works for scenarios with the same game rules and the same time of day, so it is used for skill
tests, not for milestone or chain runs.

### Docker for the lab server and CI

The same jobs can run in containers (`itzg/minecraft-server` with `TYPE=PAPER`,
`VERSION=1.21.4`) when the team shares a lab machine. On laptops plain processes are simpler and
faster to start, so Docker is optional.

## 6.6 Watching runs live

Every run writes the same event stream (schema in P1). The important event kinds:

| Event                                                                       | Used for                                                                     |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `milestone` (measured milestone reached, with game time)                    | Progress bars, milestone times                                               |
| `plan.strategy`, `plan.task`, `plan.worker`, `plan.report`, `plan.revision` | Plan view, plan metrics ([03](03-planning-and-status.md#37-seeing-the-plan)) |
| `skill.start` / `skill.end` (with result code and duration)                 | Skill success rates, SimBody statistics                                      |
| `mission.*` (issued, accepted, refused, reported, done, failed)             | Coordination metrics                                                         |
| `speech`, `thought`, `observation`, `belief`                                | The existing per-run dashboard                                               |
| `llm` (agent, model, tokens, latency)                                       | Cost and latency                                                             |
| `agent.idle`, `agent.stuck`, `death`, `gm.assist`                           | Alerts                                                                       |

**Mission Control** (P7) is a web page that lists every running and finished run:

- one row per run: scenario, variant, seed, elapsed game time, milestone progress bar, LLM cost so far;
- the commander's current approach in one line, its last revision reason, and a link to the Plan view;
- per agent: current task and step, last status report, last line said, health, idle/stuck flag;
- alerts: stuck for more than 60 s, deaths, repeated failures, LLM errors;
- a link to the per-run spectator dashboard (3D view, speech, beliefs) that already exists;
- buttons: stop run, capture checkpoint now, open the log.

The collector tails `runs/*/events.jsonl` instead of receiving events over the network, so a
crashed run never takes the dashboard down and finished runs can be replayed the same way.

## 6.7 Comparing ideas

Testing a new idea is a **variant**: a named set of config overrides (for example
`commander-model=strong`, `deliberation=async`, `personas=oracle`). A batch is
`scenarios × variants × seeds`:

```bash
npm run sim -- batch --suite milestone-iron --variant baseline,async-deliberation --seeds 10 --parallel 8
```

```bash
npx sim report runs/batch-2026-12-14 --by variant
```

The report prints success rates with 95 % Wilson intervals, median milestone times, idle share,
deaths, plan revisions, report accuracy and LLM cost per variant. Ten runs per cell is the minimum; with ten runs a success rate is
only known to about ±30 points, so a variant only counts as better when the intervals separate or
the effect holds over two batches.

Variants change the agents' setup (model, tools, runtime settings, persona mix), never their
plans; a variant that inserts a strategy into a prompt is not allowed.

LLM output varies between runs even at temperature 0, so every claim is about a rate over many
runs, never about one run.

## 6.8 Continuous integration

| Trigger    | Runs                                                                     | Where                                                            |
| ---------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Every push | Type check, T1 unit tests, T2 SimBody tests with the stub LLM            | GitHub-hosted runner                                             |
| Nightly    | T3 smoke suite (about 10 short scenarios, LLM replay with live fallback) | Self-hosted runner on the lab machine (needs Java 21 and memory) |
| Nightly    | One L2 chain, live LLM                                                   | Lab machine                                                      |
| Weekly     | Full scenario suite × 10 seeds, one L3 attempt, report to the team       | Lab machine                                                      |

The nightly report (success rates per scenario and their change since the previous night) is the
first thing the team looks at on a working day. A drop points straight at the scenario and the
commit range.
