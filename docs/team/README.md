# Working in parallel: five people, five agents

The remaining 33 tasks of the [task graph](../dragon/05-task-graph.md) are split into five lanes, one
per person. Each person gives their coding agent one brief and lets it work through the lane in
order. All five start on the same day.

| Lane | Brief                                                | Person                   | Tasks, in order             |
| ---- | ---------------------------------------------------- | ------------------------ | --------------------------- |
| 1    | [Platform and simulation](lane-1-platform.md)        | Matthew                  | P5, P6, P9, P7, P10, P8, E1 |
| 2    | [World skills](lane-2-world-skills.md)               | Eugene                   | P4, S3, S5, S9, S8, S11     |
| 3    | [Combat, survival and the End](lane-3-combat-end.md) | Zhenya                   | S1, S2, S7, S6, S12, S10    |
| 4    | [Minds and coordination](lane-4-minds.md)            | Matthew (covering Artem) | A2, K4, A1, A3, A5, A6, E2  |
| 5    | [Planning and results](lane-5-planning-results.md)   | Yaroslav                 | K2, K3, S4, A4, E3, E4, E5  |

**Where things stand:** [docs/STATUS.md](../STATUS.md) lists what each lane has finished, what
is merged but not yet measured, what has not started, and the updated plan. The issue list is the
live to-do list; filter it by your lane's label.

Why lanes and not "everyone builds a whole system": five copies of commander, workers and skills
cannot be merged. Lanes can run at the same time because tasks depend on the shared types in
`src/contracts/`, not on each other's finished code; until the real thing lands, each lane builds
against the contract and a stub (table below).

## Kickoff

1. **Merge PRs #6 → #11 into `main`, in order.** Every lane branches from a `main` that has the
   contracts, RCON, the LLM gateway, the fact tools and the spike results.
2. **Decide on PRs #2, #3 and #4.** They were written on the old layout (before P0) and cannot be
   merged. List what is worth keeping as notes on the matching tasks, then close them.
3. **Assign each person the issues with their lane's label.**
   Every open task has an issue ([#13–#47](https://github.com/Mrjoulin/minecraft-agents/issues))
   with its "done when", what it waits for and a link to the brief. Two are not in the task graph:
   #13 (persona hook contract for skills, lane 4) and #14 (Paper server profile, the rest of P2,
   lane 1).
4. **Each person sets up their own server** (see [AGENTS.md](../../AGENTS.md#setup)) and their own
   `.env`. Two people on one machine use different ports: `MC_PORT`, `RCON_PORT`, `VIEWER_PORT`,
   `DASHBOARD_PORT` (for example +10 per person) and separate server folders.
5. **Start the agents** with: "Read `docs/team/lane-N-….md` and work through it."

## Who owns which files

One owner per folder. A change in a folder you do not own is fine, but it goes through a pull
request that the owner reviews. This is what keeps merges painless.

| Lane | Owns                                                                                                                                                                                                                                  |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `sim/runner/`, `sim/simbody/`, `sim/kits.ts`, milestone scenarios in `sim/scenarios/milestones/`, `src/gm/` (world control, setup, checkpoints, assists), `apps/`, `.github/`, `scripts/`                                             |
| 2    | `sim/worlds/`, `src/body/skills/{mining,navigation,food,portal,stronghold}/`, `src/body/vendor/` (pathfinder fork), their scenarios in `sim/scenarios/<area>/`                                                                        |
| 3    | `src/body/` core (connection, executor, context, `create-body.ts`, `index.ts`, skill registry), `src/body/skills/{survival,combat,ranged,nether,end}/`, `sim/spikes/`, their scenarios                                                |
| 4    | `src/coordination/`, `src/memory/`, `src/personas/`, `src/llm/`, `src/agents/runtime/`, `src/agents/worker/`, `src/agents/commander/beliefs/` and the observer, worker prompts, `sim/report/`                                         |
| 5    | `src/knowledge/`, `src/planning/`, `src/body/skills/crafting/`, `src/agents/commander/` (except beliefs), commander prompts, Game Master progress measurement (`src/gm/measure/`), `sim/chains/`, `sim/experiments/`, `docs/results/` |
| All  | `src/contracts/`, `src/config/`, `src/runtime/`, `src/telemetry/`, `src/cli/`, `package.json`, lint configs, `AGENTS.md`, `docs/dragon/`                                                                                              |

Rules for the shared files:

- **`src/contracts/`**: additive changes (a new optional field, a new event kind, a new schema)
  need approval from lane 1 and every lane that uses the changed file. Breaking changes (rename,
  remove, make required) need all five. Keep contract changes in their own small PR.
- **`src/config/load-config.ts`**: add your variables in one block with a comment naming the lane;
  never reorder other blocks.
- **`package.json`**: one new dependency per PR, with the reason from
  [07 Tech stack](../dragon/07-tech-stack.md). On a lockfile conflict, take `main`'s lockfile and
  run `npm install` again; never merge lockfile hunks by hand.
- **Skill registry** (lane 3): other lanes add one line per skill area, nothing else.
- **`src/cli/`**: one file per entry point; add yours, do not edit others'.
- **New modules** (`planning`, `memory`, `sim/report`, …): add their row to the dependency rules in
  [CODE_GUIDELINES.md §3](../CODE_GUIDELINES.md#3-dependency-rules) and `.dependency-cruiser.cjs` in
  the same PR.

## What each lane waits for, and what to use until then

| Lane needs                     | From lane | Expected  | Until then                                                                                                  |
| ------------------------------ | --------- | --------- | ----------------------------------------------------------------------------------------------------------- |
| S1 skill runtime               | 3         | day 3–4   | Write skills as `SkillSpec` from `src/contracts/skills.ts` and test `run()` directly                        |
| P5 scenarios                   | 1         | week 2–3  | Write scenario files with `defineScenario` now; test against a live server with `sim/checks/`-style scripts |
| P4 world templates             | 2         | week 1–2  | The local test world and `/locate` over RCON                                                                |
| K2, K3 plans                   | 5         | week 2–3  | The plan schemas in `src/contracts/plans.ts` and an in-memory store                                         |
| K4 memory                      | 4         | week 2    | An in-memory map with the same interface                                                                    |
| A1, A2 runtime                 | 4         | week 2–4  | The prototype loop with the LLM in `stub` mode                                                              |
| Persona hook points for skills | 4         | week 1    | Leave a `hooks` field in your skill context; lane 4 drafts the general contract first                       |
| P8 SimBody                     | 1         | week 7–8  | Real server plus LLM `stub` or `replay`                                                                     |
| S10, S11, S12                  | 2, 3      | week 9–10 | Game Master assists, logged as `gm.assist`                                                                  |

The first week matters most: **S1 (lane 3) moves the existing skills into
`src/body/skills/<area>/` and must land within three or four days.** Until it does, lanes 2 and 5
work on P4 and K2, which do not touch `src/body/`.

## How every agent works

- **One task, one branch, one pull request**, branched from the latest `main` (`s3-mining`, not a
  stack of branches). Pull `main` every morning and rebase before opening the PR. Find the task's
  issue with `gh issue list --label "lane 3: combat and End"` and write `Closes #<issue>` in the
  PR, so the board shows what is done.
- **Small PRs, merged into `main` at least weekly.** A large task (L) lands in two or three PRs
  behind a working interface, not as one big one at the end.
- **`npm run check` passes before every push**, and every PR ships a test or a scenario. A skill is
  done when its scenario passes at the target rate, not when it worked once.
- **Blocked? Move on.** If a task waits for another lane, build against the stub, open a draft PR,
  and take the next task in your list. Never write the other lane's part yourself.
- **The rules of the experiment in [AGENTS.md](../../AGENTS.md#rules-of-the-experiment-do-not-break-these)
  apply to every lane**: no strategy in any prompt, config or scenario (the one exception is the reported-apart
  `commanderBriefing: speedrun-route` arm of E4); facts only through lookup
  tools; agents never see M0–M8 or personas.
- **LLM budget.** Lanes 1–3 use `stub` or `replay` for everything. Lanes 4 and 5 record a run once
  (`record`) and replay it while developing. Live batches only for measurements.
- **Weekly integration.** Once a week the team runs the current best chain from `main`; missing
  phases are skipped with a logged Game Master assist.
- Each lane's agent writes what it learns about the game into
  [09 Game mechanics](../dragon/09-game-mechanics.md) and its pitfalls into AGENTS.md, in a separate
  small `docs:` PR so these files do not collect conflicts.
