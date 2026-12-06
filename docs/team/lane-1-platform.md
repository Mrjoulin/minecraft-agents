# Lane 1: Platform and simulation

Brief for the agent of lane 1. Start it with: "Read `docs/team/lane-1-platform.md` and work
through it." The team rules are in [README.md](README.md); they apply to every task below.

You build what every other lane tests with: scenarios, checkpoints, parallel runs, CI, the
dashboards and SimBody. The other lanes are waiting for P5 most, so make it usable early and grow
it afterwards.

## Read first

- [AGENTS.md](../../AGENTS.md), [CODE_GUIDELINES.md](../CODE_GUIDELINES.md)
- [06 Simulation and testing](../dragon/06-simulation-and-testing.md): all of it, it is your spec
- [03 Planning and status §3.7](../dragon/03-planning-and-status.md#37-seeing-the-plan) for P10
- [01 Goal §1.3–1.5](../dragon/01-goal-and-game-plan.md) for the milestones you measure and save
- `src/contracts/scenario.ts`, `events.ts`, `plans.ts`; `src/gm/` (RCON console, world setup)

## Tasks, in order

"Done when" for each task is in the [task graph](../dragon/05-task-graph.md#51-task-list).

| #   | Task    | What                                                     | Waits for                    | Notes                                                                                                                                                                          |
| --- | ------- | -------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **P5**  | Scenario runner and checkpoints                          | —                            | First PR within a week: run one skill scenario (synthetic start, predicate, timeout, `runs/<id>/result.json`). Checkpoint save/restore follows in a second PR                  |
| 2   | **P6**  | Parallel orchestrator                                    | P5                           | One server per run (doc 06 §6.5): ports, world clones, queue, retries                                                                                                          |
| 3   | **P9**  | CI                                                       | P5                           | GitHub Actions: `npm run check` on every push first (do this as soon as P5 starts, it is small); nightly smoke scenarios with LLM `replay` later                               |
| 4   | **P7**  | Mission Control                                          | —                            | `apps/mission-control/`, reads run files and events only                                                                                                                       |
| 5   | **P10** | Plan view                                                | P7, K3 (lane 5)              | `apps/plan-view/`; start from recorded plan events (`plan.*` in `src/contracts/events.ts`)                                                                                     |
| 6   | **P8**  | SimBody                                                  | K1 (done)                    | `sim/simbody/` implements the same `SkillSpec` skills with timings; lanes 4 and 5 need it to test minds cheaply. Start with constant timings, learn from real runs later       |
| 7   | **E1**  | Scenario suite: checkpoints at M0–M8 and skill scenarios | P4 (lane 2), P5              | Milestone scenarios are yours; skill lanes write their own skill scenarios. Collect and tag all ≥ 25                                                                           |
| —   | P2 rest | Paper server profile                                     | your approval to download it | Faster start for parallel runs. Re-check the S0 bed spike on Paper first: Spigot ignored bed blasts on a landing dragon until 2022 ([09 §9.2](../dragon/09-game-mechanics.md)) |

## Files

You own `sim/runner/`, `sim/simbody/`, `sim/kits.ts`, `sim/scenarios/milestones/`, `src/gm/`
(except `src/gm/measure/`, lane 5), `apps/`, `.github/` and `scripts/`. You are also the first
reviewer of every `src/contracts/` change.

## Things already learned

- **Set the difficulty in every scenario.** The test world is Peaceful, which turns off blazes,
  endermen, bartering and explosion damage. Dragon-run scenarios set `difficulty normal` and the
  game mode explicitly.
- Read health and other numbers over RCON (`data get entity … Health`), not from the bot.
- One server per world folder; a second start fails on `session.lock`. The orchestrator must give
  every run its own folder and ports (all four are in `src/config/load-config.ts`).
- Checkpoints must include agent memories and mission queues, not only the world (doc 06 §6.3).
- Scenarios never contain a strategy: team scenarios always say "Defeat the Ender Dragon"
  (`DRAGON_GOAL` in the contracts), and measured milestones are never shown to agents.
- Only `sim/runner` and `src/cli` may print; everything else records events.

## After each task

Open the PR to `main` with the task ID, what you tested and run counts. Tell the other lanes in
the team chat when P5, P6 and P8 land, because their "done when" depends on them.
