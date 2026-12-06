# Lane 5: Planning and results

Brief for the agent of lane 5. Start it with: "Read `docs/team/lane-5-planning-results.md` and work
through it." The team rules are in [README.md](README.md); they apply to every task below.

You build the plan tools and plan store, crafting, the commander mind, and at the end the chained
runs, experiments and final report.

## Read first

- [AGENTS.md](../../AGENTS.md), especially rules 1, 2, 3 and 7 of the experiment, and
  [CODE_GUIDELINES.md](../CODE_GUIDELINES.md)
- [03 Planning and status](../dragon/03-planning-and-status.md): all of it, it is your spec
- [01 Goal and game plan](../dragon/01-goal-and-game-plan.md): autonomy levels, M0–M8, metrics
- [09 Game mechanics §9.7](../dragon/09-game-mechanics.md): candidate fact tools
- `src/contracts/plans.ts`, `criteria.ts`; `src/knowledge/` (K1 lookup tools); `src/body/crafting.ts`

## Tasks, in order

"Done when" for each task is in the [task graph](../dragon/05-task-graph.md#51-task-list).

| #   | Task   | What                                                       | Waits for                   | Notes                                                                                                                                                         |
| --- | ------ | ---------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **K2** | `materials(item, n, inventory)` and `check_plan`           | K1 (done)                   | In `src/knowledge/` and `src/planning/`. Checks reject malformed plans only (names, measurable criteria, cycles, sizes); they never rewrite one               |
| 2   | **K3** | Plan store and progress measurement                        | P1, K1 (done)               | New module `src/planning/` (store, revisions, diffs) and `src/gm/measure/` (`doneWhen` evaluated by the Game Master, stall watchdog). Lane 1 needs it for P10 |
| 3   | **S4** | Crafting with intermediates, smelting                      | S1 (lane 3), K1             | `src/body/skills/crafting/`; never gathers raw materials by itself. Lane 2 needs it for S8, S9 and S11, so do not leave it late                               |
| 4   | **A4** | Commander 2.0: own strategy, revisions, assignment, audits | A1, A2 (lane 4), K2, K3, K4 | `src/agents/commander/` (lane 4 owns `beliefs/`); start with the prototype commander **after removing `HUT_BRIEF`**, LLM `stub`, then SimBody                 |
| 5   | **E3** | Chained runs (L2) and full runs (L3)                       | E1, A3, A4, S10, S11, S12   | `sim/chains/`; until the skills exist, chain with logged Game Master assists                                                                                  |
| 6   | **E4** | Ablations                                                  | E1, E2, A5, A6              | `sim/experiments/`: hidden vs oracle vs no personas, with and without fact tools, commander model, number of workers, revision limits                         |
| 7   | **E5** | Final demo and report                                      | E3, E4                      | `docs/results/`, video with the existing overlay pipeline                                                                                                     |

## Files

You own `src/knowledge/`, `src/planning/`, `src/body/skills/crafting/`, `src/agents/commander/`
(except `beliefs/`), the commander prompts, `src/gm/measure/`, `sim/chains/`, `sim/experiments/`
and `docs/results/`.

## Things to protect

- **The commander writes its own strategy from "Defeat the Ender Dragon" alone.** No phase list,
  item counts or order of work in any prompt, config or scenario. Delete `HUT_BRIEF`; do not copy it.
- Fact tools answer questions like a player's wiki (recipes, sources, missing materials, explosion
  damage if you add it). They never suggest what to do.
- M0–M8 are measured by the Game Master and never shown to agents. Measured progress never goes
  back into an agent's context.
- The commander learns only from its own sight (28 blocks), what it hears, and chest audits.
- Keep the crafting fixes: one recipe unit per call, retry on "updateSlot timeout"
  (`craftWithRetry`).

## LLM use

Record a real run once (`record` mode), then develop the commander against `replay` and `stub`.
Live batches only for measurements, and only when the team agrees.

## After each task

Open the PR to `main` with the task ID, the test or scenario, and for plans the plan metrics from
doc 01 §1.5 (quality, stability, revisions).
