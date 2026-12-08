# 5. Task graph

The work is split into 39 tasks in five lanes. Most dependencies are on _interfaces_, not on
finished implementations: once the contracts (P1) exist, a task can be built and tested against
stubs, recorded logs or the fast simulator, and plugged into the real thing later. The
"start early with" column says what to use in the meantime.

Lanes (these are areas of work; [08-roadmap.md](08-roadmap.md) assigns them to people):

- **P – Platform and simulation**: server control, scenarios, parallel runs, dashboards, LLM gateway.
- **K – Knowledge and plans**: fact lookup tools, plan store and progress measurement, memory.
  No task writes a plan for the agents; see [03-planning-and-status.md](03-planning-and-status.md).
- **S – Skills**: everything the bodies can do.
- **A – Agents and coordination**: runtime, worker and commander minds, mission protocol, personas.
- **E – Evaluation**: scenario suite, metrics, chained runs, experiments, final demo.

Task IDs start with the lane letter; game milestones are M0–M8 ([01](01-goal-and-game-plan.md#13-milestones-we-measure)).

Sizes: **S** ≤ 3 person-days, **M** ≈ 1 person-week, **L** ≈ 2 person-weeks.
**Wave** is the earliest wave a task can start in, given its dependencies; the
[roadmap](08-roadmap.md) maps waves onto sprints.

## 5.1 Task list

### P – Platform and simulation

| ID  | Task                                                                                                                                               | Depends on | Wave     | Size | Start early with       | Done when                                                                                                                                                        |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | -------- | ---- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0  | Repository skeleton and tooling, then move the prototype into it ([CODE_GUIDELINES.md](../CODE_GUIDELINES.md), sections 2, 11 and 13)              | —          | before 0 | M    | —                      | Layout, TypeScript, Prettier, ESLint, dependency-cruiser, Vitest and `npm run check` in place; prototype moved with unchanged behaviour; hut demo and tests pass |
| P1  | Typed contracts: skill API, failure codes, events, observations, mission packet, scenario schema (TypeScript + zod)                                | —          | 0        | S    | —                      | Types published in `src/contracts/`, reviewed by every lane                                                                                                      |
| P2  | World control over RCON (replaces the console pipe) and a Paper server profile tuned for tests                                                     | —          | 0        | S    | —                      | `gm.run(cmd)` returns command output; server starts in < 15 s with a template world                                                                              |
| P3  | LLM gateway 2.0: modes `live / record / replay / stub`, per-agent model, budget and rate limit, latency metrics                                    | —          | 0        | M    | Current `src/llm.js`   | A run recorded in `record` replays byte-identical in `replay` with no network                                                                                    |
| P4  | World templates: seed catalogue, chunk pre-generation, recorded coordinates of fortress, bastion, stronghold, villages                             | P2         | 1        | M    | Hand-picked seeds      | `sim/worlds/*.json` manifests; build script recreates a template from its seed                                                                                   |
| P5  | Scenario runner and checkpoints: setup from a scenario file, success predicate, timeout, result JSON; save/restore of world + inventories + memory | P1, P2     | 1        | L    | Prototype GM functions | One command runs one scenario and writes `runs/<id>/result.json`                                                                                                 |
| P6  | Parallel orchestrator: port allocation, world cloning, run queue, N concurrent runs, retries, artefacts per run                                    | P5         | 2        | M    | Two hard-coded runs    | `sim run --suite p2 --parallel 6` runs and collects every result                                                                                                 |
| P7  | Mission Control dashboard: all runs, milestone progress bars, live event tail, link to the per-run 3D view                                         | P1         | 1        | M    | Existing JSONL logs    | Shows six live runs and finished-run summaries                                                                                                                   |
| P8  | SimBody: abstract simulator that implements the skill API with timings and success rates learned from real runs                                    | P1, K1     | 2        | L    | Constant timings       | A worker/commander pair plays M0–M8 in SimBody in < 1 minute of wall time                                                                                        |
| P9  | CI: type check + unit tests on every push; smoke scenarios with LLM replay nightly                                                                 | P5         | 2        | S    | —                      | GitHub Actions green; nightly report artefact                                                                                                                    |
| P10 | Plan view: strategy with revision history and diffs, task board with reported / measured / believed progress, worker plans, timeline               | P7, K3     | 2        | M    | Recorded plan events   | Shows every plan revision of a recorded run, live and in replay                                                                                                  |

### K – Knowledge and planning

| ID  | Task                                                                                                                                                             | Depends on | Wave | Size | Start early with | Done when                                                           |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ---- | ---- | ---------------- | ------------------------------------------------------------------- |
| K1  | Fact lookup tools from `minecraft-data`: `recipe`, `sources` (craft, smelt, mine with tool tier, drops, barter, loot)                                            | —          | 0    | M    | —                | `sources('ender_eye')` lists every route with its needs; unit tests |
| K2  | `materials(item, n, inventory)` tool and `check_plan` (form checks: names, criteria, cycles, size limits)                                                        | K1         | 1    | M    | —                | Tools callable by the LLM; tests with good and malformed plans      |
| K3  | Plan store and progress measurement: versioned strategy / task / worker-plan / report documents, diffs, `doneWhen` evaluation by the Game Master, stall watchdog | P1, K1     | 1    | M    | —                | Measured progress for every task in a recorded run; revision diffs  |
| K4  | Per-agent memory store (SQLite): world points, episodes, social log, decay                                                                                       | P1         | 1    | M    | In-memory map    | Survives restarts; queried by skills (`return_to`) and prompts      |

### S – Skills

| ID  | Task                                                                                         | Depends on | Wave | Size | Start early with         | Done when                                                         |
| --- | -------------------------------------------------------------------------------------------- | ---------- | ---- | ---- | ------------------------ | ----------------------------------------------------------------- |
| S0  | Spikes: dragon damage, crystal shot, eye tracking, portal travel, bartering, beds in the End | P2         | 0    | M    | Manual `/tp` setups      | One short report per spike with a go / fallback decision          |
| S1  | Skill runtime and executor: AbortSignal, timeouts, result codes, events, priority chains     | P1         | 1    | M    | Prototype skills         | Existing skills ported; chain pre-emption covered by tests        |
| S2  | Survival and needs: eat, equip best, flee lava/void/mobs, shelter or sleep at night          | S1         | 2    | M    | —                        | Bot survives 3 nights in the "night survival" scenario            |
| S3  | Gathering and mining: tool choice, branch mining, lava and cave safety                       | S1         | 2    | L    | —                        | ≥ 90 % success on "iron × 12 from surface"                        |
| S4  | Crafting (with intermediates) and smelting from recipe data                                  | S1, K1     | 2    | M    | —                        | Crafts every M1–M3 item from raw materials                        |
| S5  | Navigation and exploration: vendored pathfinder fixes, long travel, return to POI            | S1         | 2    | L    | —                        | 1,000-block trip and back without help in ≥ 90 % of runs          |
| S6  | Melee combat with shield and retreat                                                         | S2         | 3    | M    | —                        | Wins ≥ 90 % of 1-vs-3 zombie fights in iron gear                  |
| S7  | Ranged combat (bow), arrow management                                                        | S1, S0     | 2    | M    | —                        | Hits static targets at 20–40 blocks ≥ 70 %                        |
| S8  | Food and wool: hunt, breed, shear, farm crops, cook                                          | S3, S4     | 3    | M    | —                        | Team of 4 kept fed for 2 in-game days; 4 beds crafted             |
| S9  | Nether portal: obsidian and bucket casting, enter/exit, link memory                          | S3, S4, S5 | 3    | M    | —                        | Portal lit and used both ways in ≥ 80 % of runs                   |
| S10 | Nether operations: find fortress, kill blazes, barter or hunt endermen                       | S6, S7, S9 | 4    | L    | —                        | 7 rods and 14 pearls from the Nether checkpoint in ≥ 50 % of runs |
| S11 | Stronghold: craft eyes, throw and triangulate, travel, dig, fill frames                      | S4, S5, S0 | 3    | L    | `/locate` in early tests | Portal opened from the "eyes ready" checkpoint in ≥ 60 % of runs  |
| S12 | The End: destroy crystals, detect perching, kill the dragon, void safety                     | S6, S7, S0 | 4    | L    | —                        | Dragon killed from the End-arrival checkpoint in ≥ 50 % of runs   |

### A – Agents and coordination

| ID  | Task                                                                                                                                  | Depends on         | Wave | Size | Start early with                                                          | Done when                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ---- | ---- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| A1  | Agent runtime 2.0: async deliberation, task queues, idle and stuck watchdogs                                                          | S1, P3             | 2    | M    | LLM `stub` mode                                                           | Idle share < 10 % in the "iron age" scenario                                                      |
| A2  | Mission protocol: packets, accept/negotiate/refuse, reports, rendezvous, couriers, shout rules                                        | P1                 | 1    | M    | Existing speech bus                                                       | Protocol tests: in-person rule, overhearing, courier delivery                                     |
| A3  | Worker mind 2.0: own step plans for assigned tasks, re-planning on failure, structured status reports, escalation to the commander    | A1, A2, K2, K3, K4 | 3    | L    | LLM stub + scenario runner; SimBody once P8 lands                         | Workers complete M1–M2 missions with no commander follow-up                                       |
| A4  | Commander 2.0: strategy from the goal alone, revisions on triggers, task assignment from beliefs, briefings, rendezvous route, audits | A1, A2, K2, K3, K4 | 3    | L    | Prototype commander without its hand-written brief; SimBody once P8 lands | Writes and revises its own strategy; drives a team from an empty world to iron tools for everyone |
| A5  | Personas for the long game: hooks in every new skill, motive pressure, guard tests                                                    | A3                 | 4    | M    | —                                                                         | Every trait and motive is visible in at least two phases                                          |
| A6  | Evidence and beliefs 2.0: observations of mining, combat, trades, audits                                                              | A4                 | 4    | M    | Recorded runs                                                             | Beliefs cite observed behaviour in live runs; deduction accuracy reported, not a target           |

### E – Evaluation

| ID  | Task                                                                                                                                                                                                 | Depends on                | Wave | Size | Start early with | Done when                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ---- | ---- | ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| E1  | Scenario suite: checkpoints at the M0–M8 milestones (same goal, later start) and skill scenarios, with seeds and pass criteria                                                                       | P4, P5                    | 2    | M    | Scenario stubs   | ≥ 25 scenarios in `sim/scenarios/`, each tagged with phase and skills                                              |
| E2  | Metrics and comparison reports: success rates, milestone times, idle share, cost                                                                                                                     | P6, P7                    | 3    | M    | Prototype logs   | `sim report` prints the tables in [01](01-goal-and-game-plan.md#15-what-effective-and-well-coordinated-means-here) |
| E3  | Chained runs (L2) and full-run attempts (L3)                                                                                                                                                         | E1, A3, A4, S10, S11, S12 | 5    | L    | —                | Nightly L2 chain with per-milestone success rates                                                                  |
| E4  | Ablations: hidden vs oracle vs no personas; with vs without fact tools; commander model size; number of workers; revision limits; commander briefing (informed `speedrun-route` arm, reported apart) | E1, E2, A5, A6            | 5    | M    | —                | Results table with ≥ 10 runs per condition                                                                         |
| E5  | Final demo and report: video (existing overlay pipeline), written results                                                                                                                            | E3, E4                    | 6    | M    | —                | Video + report delivered                                                                                           |

## 5.2 Graph

```mermaid
flowchart LR
  subgraph P[Platform and simulation]
    P0[P0 Skeleton + tooling]
    P1[P1 Contracts]
    P2[P2 RCON + Paper]
    P3[P3 LLM gateway 2.0]
    P4[P4 World templates]
    P5[P5 Scenario runner + checkpoints]
    P6[P6 Parallel orchestrator]
    P7[P7 Mission Control]
    P8[P8 SimBody]
    P9[P9 CI]
    P10[P10 Plan view]
  end
  subgraph K[Knowledge]
    K1[K1 Fact lookup tools]
    K2[K2 Materials + plan checks]
    K3[K3 Plan store + progress]
    K4[K4 Memory]
  end
  subgraph S[Skills]
    S0[S0 Spikes]
    S1[S1 Skill runtime]
    S2[S2 Survival]
    S3[S3 Mining]
    S4[S4 Crafting]
    S5[S5 Navigation]
    S6[S6 Melee]
    S7[S7 Bow]
    S8[S8 Food + wool]
    S9[S9 Nether portal]
    S10[S10 Nether ops]
    S11[S11 Stronghold]
    S12[S12 The End]
  end
  subgraph A[Agents]
    A1[A1 Runtime 2.0]
    A2[A2 Mission protocol]
    A3[A3 Worker 2.0]
    A4[A4 Commander 2.0]
    A5[A5 Personas long game]
    A6[A6 Evidence 2.0]
  end
  subgraph E[Evaluation]
    E1[E1 Scenario suite]
    E2[E2 Metrics]
    E3[E3 Chained runs]
    E4[E4 Ablations]
    E5[E5 Final demo]
  end
  P0 --> P1 & P2 & P3 & K1 & S0
  P2 --> P4 & P5 & S0
  P1 --> P5 & P7 & P8 & K3 & K4 & S1 & A2
  P5 --> P6 & P9 & E1
  P4 --> E1
  K1 --> K2 & K3
  P7 & K3 --> P10
  K1 --> P8 & S4
  S1 --> S2 & S3 & S4 & S5 & S7 & A1
  P3 --> A1
  S0 --> S7 & S11 & S12
  S2 --> S6
  S3 & S4 --> S8
  S3 & S4 & S5 --> S9
  S6 & S7 & S9 --> S10
  S4 & S5 --> S11
  S6 & S7 --> S12
  A1 & A2 & K2 & K3 & K4 --> A3
  A1 & A2 & K2 & K3 & K4 --> A4
  A3 --> A5
  A4 --> A6
  P6 & P7 --> E2
  E1 & A3 & A4 & S10 & S11 & S12 --> E3
  E1 & E2 & A5 & A6 --> E4
  E3 & E4 --> E5
```

## 5.3 Waves: what can run at the same time

| Wave     | Tasks that can start (all dependencies met)             | Count |
| -------- | ------------------------------------------------------- | ----- |
| before 0 | P0: the whole team, first two to three days of sprint 1 | 1     |
| 0        | P1, P2, P3, K1, S0                                      | 5     |
| 1        | P4, P5, P7, K2, K3, K4, S1, A2                          | 8     |
| 2        | P6, P8, P9, P10, S2, S3, S4, S5, S7, A1, E1             | 11    |
| 3        | S6, S8, S9, S11, A3, A4, E2                             | 7     |
| 4        | S10, S12, A5, A6                                        | 4     |
| 5        | E3, E4                                                  | 2     |
| 6        | E5                                                      | 1     |

Wave 2 is the widest: with five people it takes more than one sprint, and that is where the
skills lane needs two people.

## 5.4 Critical path

```
P0 → P1 → S1 → S2 → S6 → S10 / S12 → E3 → E5
```

Everything on this path is a skill, so skills get the most people and the earliest start. Two
things shorten it:

- **S0 spikes in week 1.** If the dragon cannot be damaged with a plain attack, we find out on day
  three, not in week nine.
- **Checkpoint scenarios (P5).** S10, S11 and S12 are developed from their own checkpoints
  (Nether entrance, eyes ready, End arrival) while earlier phases are still unreliable, so the
  End work does not wait for the overworld to be finished.

## 5.5 Rules for working in parallel

1. **Structure first.** P0 lands before anything else, so every lane starts in the layout and
   with the checks from [CODE_GUIDELINES.md](../CODE_GUIDELINES.md); `npm run check` must stay green
   on `main`.
2. **Contracts first, then freeze.** P1 is reviewed by one person from every lane and then changed
   only through a pull request that every lane approves.
3. **Every task ships with a scenario or a test.** A skill is not done when it works once; it is
   done when its scenario passes at the target rate in the parallel runner.
4. **Integrate weekly.** `main` must always run the current best full chain, even if some milestones
   are stubbed by the Game Master (for example, "give 7 blaze rods" while S10 is not done).
5. **Stubs are explicit.** A stubbed milestone is logged as `gm.assist` and is excluded from L2/L3
   success numbers.
