# 1. Goal and game plan: defeat the Ender Dragon

## 1.1 The goal

The team (one commander, three to five workers) starts in a fresh survival world with empty
inventories and must kill the Ender Dragon. The rules of the prototype stay in force:

- Workers keep their hidden traits and secret motives and never state them.
- The commander gives orders only in person (within 6 blocks) and learns about the workers only
  from what it sees and hears.
- Speech is proximity-based (whisper 4 / talk 14 / shout 40 blocks).
- **The goal is the only instruction.** The team is told "defeat the Ender Dragon" and nothing
  else. The commander works out the strategy and assigns tasks; each worker plans its own task;
  plans change as the game goes. We see every plan and every status report, but we do not write
  them ([03-planning-and-status.md](03-planning-and-status.md)). The one exception is the
  "informed" E4 arm `commanderBriefing: speedrun-route`, which hands the commander a hand-written
  route it may follow or ignore; it is reported apart and never counts as a main result
  ([AGENTS.md](../../AGENTS.md), rule 1).

The dragon is a hard goal on purpose. It needs about 40 distinct items, three dimensions, two
kinds of combat and several hours of play. AltoClef showed a single scripted bot can do it
(the first fully autonomous dragon kill, May 2021), but it took a large hand-written task tree. Our
question is different: can a team of LLM agents with hidden, partly conflicting personalities be
coordinated well enough to do it, and does the commander's deduction of those personalities make
the team measurably better?

## 1.2 Levels of autonomy

A full run from an empty world is the final target, not the first one. We measure progress on a
ladder, so every sprint produces a number even before the whole chain works.

| Level         | Meaning                                                                                    | How it is tested                         |
| ------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------- |
| L1 – phase    | Started from a checkpoint (a saved game state), the team reaches the next milestone        | Scenario suite, many short parallel runs |
| L2 – chained  | Several milestones in a row, each run starting from the real end state of the previous one | Checkpoint handoff                       |
| L3 – full run | Empty world to dead dragon with no help from the Game Master                               | Nightly full runs                        |

In every level the team's goal is the same sentence; a checkpoint only changes where the game
stands when the agents start, and they must work out what to do next themselves. The final demo
must reach L2 with at least 50 % success per milestone. L3 is the stretch goal.

## 1.3 Milestones we measure

These milestones (M0–M8; task IDs in the [task graph](05-task-graph.md) use P, K, S, A, E) are
**our measuring stick, not the agents' plan**. The agents never see this table.
The Game Master checks the exit conditions against the true game state to time the team's
progress, and saves checkpoints there so later parts of the game can be tested on their own
([06-simulation-and-testing.md](06-simulation-and-testing.md)).

The team may take another route, and that is fine: skipping diamonds by casting the portal with
buckets skips M3, and pearls may come before blaze rods. That is why the milestones that matter
for scoring (M4, M7, M8, and the ingredient counts of M5–M6) are conditions every route has to
meet, and the others (M1–M3) are recorded for information.

| #   | Phase        | Exit condition (team total unless noted)                                                               | Main skills                                                        | Typical persona conflicts                                          |
| --- | ------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| M0  | Camp         | Chest, crafting table, furnace placed; spawn point known                                               | build, craft                                                       | —                                                                  |
| M1  | Stone age    | Every agent has stone pickaxe, axe, sword; 20 food                                                     | gather, craft                                                      | animal lover refuses to kill animals for food                      |
| M2  | Iron age     | Iron pickaxe ×2, iron sword ×all, shield ×all, 2 buckets, iron armour for the End team, beds ×4 (wool) | branch mining, smelting, farming                                   | nyctophobe refuses caves; hoarder keeps iron                       |
| M3  | Diamonds     | Diamond pickaxe ×1 (obsidian), optionally diamond sword                                                | deep mining, lava safety                                           | diamond seeker hides diamonds; armour seeker spends them on armour |
| M4  | Nether entry | Lit portal; portal coordinates remembered; return path tested                                          | bucket casting or obsidian mining                                  | nyctophobe refuses the Nether                                      |
| M5  | Blaze rods   | ≥ 7 blaze rods                                                                                         | fortress search, ranged + melee vs blazes                          | —                                                                  |
| M6  | Ender pearls | ≥ 14 pearls                                                                                            | piglin bartering (gold) and/or enderman hunting                    | animal lover; hoarder keeps pearls                                 |
| M7  | Stronghold   | ≥ 12 eyes of ender; stronghold portal room found; frames filled                                        | eye throwing, triangulation, long travel, digging                  | —                                                                  |
| M8  | The End      | End crystals destroyed; dragon killed                                                                  | bow aiming, pillaring, melee timing or bed explosions, void safety | armour seeker refuses to give up armour                            |

Rough numbers behind the exit conditions:

- 12 frames, each starts with an eye with 10 % probability, so plan for 12 eyes in the portal.
- Each thrown eye breaks with 20 % probability. Triangulation needs 2–4 throws, so 14 eyes is safe.
- One blaze rod gives two blaze powder, one powder plus one pearl gives one eye: 7 rods and 14 pearls.
- Strongholds in the first ring are 1,280–2,816 blocks from the origin. Travel through the Nether
  (1 block there = 8 here) is an optimisation for later, walking works.
- Bartering gives pearls rarely, so the pearl source is an open question: the spike tasks in the
  [task graph](05-task-graph.md) compare bartering with enderman hunting before we commit.

## 1.4 One possible strategy (illustration only)

This graph shows the kind of strategy a good commander might come up with; it is not given to
the agents and nothing in the code depends on it. It is useful for us to judge their plans: does
the commander see that food, wool and iron can be worked on at the same time? Does it give each
branch to a worker whose hidden traits fit it?

```mermaid
flowchart LR
  camp[M0 Camp] --> stone[M1 Stone tools + food]
  stone --> iron[M2 Iron tools, shields, buckets]
  stone --> food[Food supply: farm / animals]
  stone --> wool[Wool → beds]
  iron --> armour[Iron armour]
  iron --> diamond[M3 Diamond pickaxe]
  iron --> portal[M4 Nether portal]
  diamond -.optional.-> portal
  portal --> blaze[M5 Blaze rods ×7]
  portal --> pearls[M6 Pearls ×14]
  iron --> gold[Gold for bartering]
  gold --> pearls
  blaze --> eyes[Eyes of ender ×14]
  pearls --> eyes
  eyes --> stronghold[M7 Find + open stronghold portal]
  armour --> kit[End kit: bow, arrows, blocks, food, beds]
  wool --> kit
  food --> kit
  stronghold --> dragonfight[M8 Crystals → dragon]
  kit --> dragonfight
```

## 1.5 What "effective and well coordinated" means here

We use these numbers in every report; [06-simulation-and-testing.md](06-simulation-and-testing.md)
describes how they are collected.

| Metric               | Definition                                                                              |
| -------------------- | --------------------------------------------------------------------------------------- |
| Phase success rate   | Share of scenario runs that reach the exit condition before the timeout                 |
| Milestone time       | In-game minutes from start to each exit condition                                       |
| Idle share           | Share of time an agent has no running skill and no pending LLM call                     |
| Parallelism          | Average number of agents doing mission work at the same time                            |
| Deaths and losses    | Deaths per run; items lost to lava, void or despawn                                     |
| LLM cost and latency | Calls, tokens, cost and p95 latency per agent per in-game hour                          |
| Deduction accuracy   | Commander's final guesses vs ground truth (traits and motives)                          |
| Deduction value      | Milestone time with hidden personas vs oracle personas vs no personas                   |
| Route briefing value | Milestone time and tokens per agent-hour, baseline vs the informed `speedrun-route` arm |
| Plan quality         | Share of the commander's milestones and tasks that were completed; tasks abandoned      |
| Plan stability       | Strategy and worker-plan revisions per game hour, with their reasons                    |
| Report accuracy      | Gap between reported and measured progress per task (and per persona)                   |
| Recovery time        | Game minutes from a blocker (failed step, missing item, death) to a revised plan        |

The last row is the research result: if the commander that deduces personalities is faster than
one that ignores them, and closer to one that is told the truth, the deduction matters.
