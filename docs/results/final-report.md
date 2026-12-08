# Final report: can an LLM team defeat the Ender Dragon?

_Status: template with the numbers that exist so far. Every table below is generated —
regenerate it, never edit the numbers by hand. As of 2026-12-06 the chained-run tooling
(E3) and the ablation harness (E4) are live and every run is an explicit Game Master
assist, so all success rates are honestly 0 %; the report fills in as the real stage and
run executors land (P5/P6/P8, E1 scenarios)._

## 1. The question and the rules

One commander LLM agent leads 3–5 worker agents with hidden personality traits and secret
motives. The team is told "Defeat the Ender Dragon" and nothing else; the commander writes
its own strategy, orders in person, and deduces personas from behaviour. The measured
milestones M0–M8 ([01 §1.3](../dragon/01-goal-and-game-plan.md)) belong to the Game Master
alone; agents never see them, and measured progress never re-enters an agent's context.
A Game Master assist is logged and never counted as success ([05 §5.5.5](../dragon/05-task-graph.md)).

## 2. Closed work (lane 5: planning and results)

| Task | What landed                                                                                                            | Where                              |
| ---- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| K2   | `materials(item, n, inventory)` and plan form checks (names, measurable criteria, cycles)                              | `src/knowledge/`, `src/planning/`  |
| K3   | Versioned plan store, revision diffs, `doneWhen` measurement, stall watchdog                                           | `src/planning/`, `src/gm/measure/` |
| S4   | Crafting with intermediates and smelting; one recipe unit per call, `craftWithRetry` kept                              | `src/body/skills/crafting/`        |
| A4   | Commander 2.0: strategy from the goal alone, revisions on triggers with anti-thrash, in-person briefings, chest audits | `src/agents/commander/`            |
| E3   | L2/L3 chained runs with per-milestone success rates                                                                    | `sim/chains/`                      |
| E4   | Ablation harness with Wilson-interval results table                                                                    | `sim/experiments/`                 |
| E5   | This report and the demo script                                                                                        | `docs/results/`                    |

## 3. Demo

The final demo is the best L2 (stretch: L3) run as a video with the existing overlay
pipeline, ending with the reveal of the hidden personas. Scene list, commands and the
recording checklist live in [demo-script.md](demo-script.md); the pipeline itself
(`npm run record`, `npm run title-card`, `npm run render-overlay`) is unchanged.

## 4. Numbers

Regenerate with `npm run chain` and `npm run experiments`, then paste the fresh tables here.

### 4.1 Chained runs: per-milestone success (L2)

```text
$ npm run chain   # logs/chains/dragon-l2/summary.md
```

(chains: 0 attempted — the checkpoint-based stage player has not landed yet; every stage of
the current chain is a logged Game Master assist)

| stage | title | attempts | reached | assisted | success |
| ----- | ----- | -------: | ------: | -------: | ------: |
| m0    | Camp  |        0 |       0 |        0 |       — |
| m1–m8 | …     |        0 |       0 |        0 |       — |

Target for the final demo: L2 with ≥ 50 % success per milestone
([01 §1.2](../dragon/01-goal-and-game-plan.md#12-levels-of-autonomy)).

### 4.2 Ablations

```text
$ npm run experiments   # logs/experiments/ablations/table-*.md
```

| condition                                                 | runs | assisted | success | 95 % CI |
| --------------------------------------------------------- | ---: | -------: | ------: | ------- |
| (10 conditions × ≥ 10 runs planned; no measured runs yet) |      |          |         |         |

Dimensions: personas hidden vs oracle vs none; with vs without fact tools; commander model
size; 2–5 workers; revision limits default/loose/off. The deduction result is §4.2 read as
"hidden vs oracle vs none": if the commander that deduces personalities is measurably
closer to the oracle than to no-personas, the deduction matters.

### 4.3 Plan metrics ([01 §1.5](../dragon/01-goal-and-game-plan.md#15-what-effective-and-well-coordinated-means-here))

Plan quality, plan stability, report accuracy and recovery time are read from the
`plan.*` events of recorded runs by the metrics report (E2); no measured runs yet.

### 4.4 Cost

LLM calls, tokens and p95 latency per agent per in-game hour come from the `llm` events;
no measured runs yet.

## 5. Risks and decisions

| Risk                              | Decision so far                                                                                       |
| --------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Dragon cannot be damaged reliably | S0 spikes done: crystals, beds, melee timings have go decisions ([S0 report](../spikes/S0-report.md)) |
| Pearls too slow                   | Spike compares bartering vs hunting; chains run with a logged assist until decided                    |
| Commander thrashes                | Anti-thrash window + critical-trigger bypass in A4; revision limits are an ablation axis              |
| Long runs die on one failure      | L2 chains from checkpoints; report per-milestone rates, not just full success                         |

## 6. Related work

AIRI's MAESTRO (AI Journey 2026; used in Sber's AIFA) is an open ecosystem that builds,
verifies and improves agents from a stated goal: it plans and executes the work, keeps
versions of the agent, tests and selects the best, stores successful and failed solutions
in an "ideas lake", and describes an agent's work as a graph of inspectable steps. Our
pipeline is a small, adversarial version of the same loop: E3's chains are the graph of
inspectable stages, E4 is the generate → verify → select step over named variants, and the
plan store with its revisions (K3, A4) is the versioning half. What we lack is MAESTRO's
ideas lake — the proposed cross-run memory of tried strategies
([#162](https://github.com/Mrjoulin/minecraft-agents/issues/162)) closes that gap, with one
hard difference: every lesson must come from measured behaviour of past runs, never from
human-written strategy (§1).

## 7. Next steps

1. Land the checkpoint-based stage player (P5/E1) into `sim/chains/` — the first honest L2 numbers.
2. Wire the real per-condition run executor (P6/P8) into `sim/experiments/` — the first ablation table.
3. Record the demo video per [demo-script.md](demo-script.md) from the best chain run.
4. Fill this report from the generated tables only.
5. Decide on the ideas-lake proposal ([#162](https://github.com/Mrjoulin/minecraft-agents/issues/162)).
