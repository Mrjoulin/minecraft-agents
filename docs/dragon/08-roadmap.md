# 8. Roadmap: 6 sprints × 2 weeks

Each sprint ends with a progress report (template in 7.4). Sprints follow the waves of the
[task graph](05-task-graph.md#53-waves-what-can-run-at-the-same-time), adjusted so that each
person has about one sprint of buffer over the semester.

## 8.1 Lanes and people

Five lanes for five people. With four people, lane 5 is split: K1–K3 and S4 go to lane 4,
A4 and E3–E5 to lane 1.

| Lane                      | Tasks                                      | Load        |
| ------------------------- | ------------------------------------------ | ----------- |
| 1. Platform               | P0 (lead), P1, P5, P6, P7, P8, P9, P10, E1 | ≈ 10 weeks  |
| 2. Skills: world          | P4, S3, S5, S8, S9, S11, part of S0        | ≈ 9.5 weeks |
| 3. Skills: combat and End | P2, S0 (lead), S1, S2, S6, S7, S10, S12    | ≈ 9 weeks   |
| 4. Minds and coordination | P3, A1, A2, A3, A5, A6, K4, E2             | ≈ 9 weeks   |
| 5. Planning and results   | K1, K2, K3, S4, A4, E3, E4, E5             | ≈ 10 weeks  |

Loads use S = 0.5, M = 1 and L = 2 person-weeks; 12 weeks per person leaves 2–4 weeks of buffer.
S0 spikes are led by lane 3, but lanes 2 and 4 take one spike each in week 1 so more of the team
learns the tooling early.

Progress and the re-plan after the first merge review (2026-12-07) are in
[docs/STATUS.md](../STATUS.md): lane 1 and most of lane 5 are done ahead of the sprint plan, lane 3 has
most of its skills merged, and lanes 2 and 4 are now on the critical path. The briefs for each lane,
with folder ownership, stubs and merge rules, are in [docs/team/](../team/README.md).

## 8.2 Sprint plan

| Sprint     | Lane 1 Platform                                            | Lane 2 World skills                        | Lane 3 Combat / End        | Lane 4 Minds             | Lane 5 Planning / results       |
| ---------- | ---------------------------------------------------------- | ------------------------------------------ | -------------------------- | ------------------------ | ------------------------------- |
| 1 (w1–2)   | P0 (whole team, days 1–3), P1, P5                          | P4, spikes: portal travel, eyes, bartering | P2, S0 lead, S1            | P3, A2                   | K1, K2                          |
| 2 (w3–4)   | P5 finish, P6, P9                                          | S3                                         | S2, S7                     | A1, K4                   | K3, S4                          |
| 3 (w5–6)   | P7, P10                                                    | S5                                         | S6, End-arrival checkpoint | A3                       | A4                              |
| 4 (w7–8)   | P8                                                         | S9, S8                                     | S12                        | A5, A6                   | A4 tuning, chain tooling for E3 |
| 5 (w9–10)  | E1, checkpoint tooling, nightly batches on the lab machine | S11                                        | S10                        | E2, tuning from run data | E3, E4                          |
| 6 (w11–12) | Buffer                                                     | Buffer                                     | Buffer                     | Buffer                   | E3, E4, E5                      |

Skills are developed from checkpoints, not in game order: the End fight (S12) starts in sprint 4,
before the Nether operations (S10) in sprint 5, because it is on the critical path and the riskiest.

## 8.3 Sprint goals, demos and metrics

### Sprint 1: foundations and spikes

- **Goal:** the prototype is moved into the new structure with all checks in place (P0, first
  days, whole team); the shared contracts exist, a scenario can be described in a file and run, and the
  risky questions about the End have answers.
- **Demo:** `sim run p8-dragon-spike` starts a server, puts a bot in the End next to the dragon
  and shows whether it can damage it; the same for the other five spikes.
- **Metrics:** six spike reports with go / fallback decisions; prototype skills ported to the
  skill contract; the fact tools answer `sources` for every item on the way to the dragon.

### Sprint 2: parallel runs and core skills

- **Goal:** many runs at once; one bot can live through the iron age.
- **Demo:** the orchestrator runs 6 parallel "iron age from stone tools" scenarios; `sim report`
  prints their results; one run opened in the existing 3D view.
- **Metrics:** success rates of the S2, S3, S4 and S7 scenarios (target ≥ 80 %); idle share with
  the new runtime (target < 10 %); runs per hour on one laptop.

### Sprint 3: the team plans and plays the early game

- **Goal:** given only "defeat the Ender Dragon", the commander writes its own strategy, assigns
  tasks in person, and workers plan and report on their tasks; the team gets from an empty world
  to iron tools for everyone (M0–M2). Mission Control and the Plan view show every run live.
- **Demo:** a team run in the Plan view: the commander's first strategy, the tasks it handed out,
  each worker's step plan, a revision after something went wrong, and the status reports.
- **Metrics:** L1 success for M0–M2; milestone times; plan quality and stability; report
  accuracy; parallelism; idle share per agent.

### Sprint 4: the portal, and the dragon from a checkpoint

- **Goal:** the team reaches a lit Nether portal (M4, with or without diamonds, depending on its
  own strategy); from the End-arrival checkpoint the team works out the fight and kills the dragon;
  personas affect every phase.
- **Demo:** a recorded dragon fight from the checkpoint; a team run that ends in the Nether.
- **Metrics:** L1 success for M3, M4 and first M8 numbers; deduction accuracy over longer runs;
  refusals and audits per persona.

### Sprint 5: the Nether, the stronghold and the first chains

- **Goal:** from their own checkpoints, the team gathers enough blaze rods and pearls and opens the
  End portal; chained runs across several milestones.
- **Demo:** from the Nether checkpoint, the team plans how to get rods and pearls (blazes,
  bartering, endermen) and collects them; from "eyes ready" it finds and opens the portal; first
  chained run M4 → M8.
- **Metrics:** L1 success for M5–M7; M8 ≥ 50 %; first L2 numbers; deaths per run.

### Sprint 6: results and final demo

- **Goal:** measured results and a final video.
- **Demo:** the best L2 (or L3) run as a video, with the reveal of hidden personas at the end.
- **Metrics:** per-milestone success in chained runs; ablation table (hidden vs oracle vs no personas;
  with vs without fact tools; commander model; number of workers); plan metrics; LLM cost per dragon kill.

## 8.4 Bi-weekly report template

Every report has the same five parts, so progress is easy to compare:

1. **Closed tasks** (IDs from the task graph) and tasks that slipped, with the reason.
2. **Demo** (live or recorded; recorded with the overlay pipeline when it involves the team).
3. **Numbers:** success rates of the sprint's scenarios with run counts, milestone times, idle
   share, LLM cost. Generated by `sim report`, not written by hand.
4. **Risks and decisions:** spike outcomes, changes to the plan or the contracts.
5. **Next sprint:** tasks and owners.

## 8.5 Risks

| Risk                                                            | Likelihood | Effect                | Mitigation                                                                                                                                      |
| --------------------------------------------------------------- | ---------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Mineflayer cannot damage the dragon or hit crystals reliably    | Medium     | End phase blocked     | S0 spike in week 1; fallbacks: bed explosions, pillaring, part-id attacks                                                                       |
| Pathfinding failures in caves, the Nether and the End           | High       | Every phase slower    | Vendored pathfinder (S5), stuck watchdog, scenario success tracking per terrain                                                                 |
| Pearls too slow to collect                                      | Medium     | M6 dominates run time | Spike compares bartering and enderman hunting; Game Master assist in chained runs until solved                                                  |
| LLM latency or rate limits with many parallel runs              | Medium     | Fewer runs per night  | Global rate limit, replay mode, stub LLM for body tests                                                                                         |
| The commander's strategies are poor or keep changing            | High       | Slow or stuck runs    | Fact tools, plan form checks, revision limits, stall watchdog; strategy quality is measured and reported, never replaced by a hand-written plan |
| Long runs die on one rare failure                               | High       | Few L3 results        | L2 chains from checkpoints; report per-milestone rates, not just full success                                                                   |
| Personas make the goal impossible (everyone refuses the Nether) | Low        | No result             | Persona mix constraints in the Game Master; at least two workers without Nether-blocking traits                                                 |
| Lanes diverge on interfaces                                     | Medium     | Integration pain      | Contracts frozen after sprint 1, weekly integration on `main`                                                                                   |
| Lab machine unavailable                                         | Medium     | Fewer parallel runs   | Laptops run 4 jobs each; arena mode for skill tests                                                                                             |
