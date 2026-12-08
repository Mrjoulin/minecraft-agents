# Next goal: defeat the Ender Dragon

Plan for turning the prototype (commander + three hidden-persona workers building a hut) into a
team that can finish Minecraft. The prototype's rules stay: hidden traits and motives, in-person
orders, proximity speech, deduction by observation.

| Document                                                  | What it covers                                                                                                                             |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [01 Goal and game plan](01-goal-and-game-plan.md)         | The goal as the only instruction, autonomy levels, milestones M0–M8 that we measure (agents never see them), an example strategy, metrics  |
| [02 Architecture](02-architecture.md)                     | Layered agent runtime that keeps agents busy, who plans what, mission protocol under the in-person rule, memory, personas in the long game |
| [03 Planning and status](03-planning-and-status.md)       | How the agents make and revise their own plans, status reports, reported vs measured progress, what code checks, the Plan view             |
| [04 Skills and tools](04-skills.md)                       | Skill contract, full skill catalogue, libraries and their state, risky skills to spike first                                               |
| [05 Task graph](05-task-graph.md)                         | 38 tasks in five lanes with dependencies, waves of parallel work, critical path                                                            |
| [06 Simulation and testing](06-simulation-and-testing.md) | Four test tiers, scenarios and checkpoints, speed-ups, parallel runs, Mission Control, comparing variants, CI                              |
| [07 Technology stack](07-tech-stack.md)                   | Every library and tool, with the alternatives considered and why we chose what we chose                                                    |
| [08 Roadmap](08-roadmap.md)                               | 6 sprints × 2 weeks, lanes per person, demos and metrics per sprint, report template, risks                                                |
| [09 Game mechanics](09-game-mechanics.md)                 | Checked 1.21.4 facts for the run (dragon, beds, eyes, Nether, bartering, difficulty), speedrun practice, where to look things up           |
| [Code guidelines](../CODE_GUIDELINES.md)                  | Repository layout, module dependency rules, TypeScript and style rules, how they are enforced, how the prototype is moved (task P0)        |

## Key decisions in one page

- **The goal is the only instruction.** The commander writes its own strategy and assigns tasks;
  workers plan their own tasks; plans change when the game does. We see every plan, revision and
  status report in the Plan view, but we never write them. Exception: the "informed" E4 arm
  `commanderBriefing: speedrun-route` gives the commander a hand-written route; it is reported apart
  from the main results.
- **Measure in levels.** The team must reach each milestone from a checkpoint (L1) before
  milestones are chained (L2) and before full runs (L3). Milestones are for our measurement only;
  the agents never see them. The final demo targets L2; L3 is the stretch goal.
- **Agents never wait for the LLM.** Three layers: reflexes and needs in code, an executor that
  runs a queue of tasks, and LLM deliberation that runs asynchronously and refills the queue.
- **Code gives facts and checks form, never content.** Lookup tools over `minecraft-data` answer
  recipe questions like a wiki; code checks that plans are well-formed and measurable; the Game
  Master measures progress separately from what agents report.
- **Orders stay in person, but get bigger.** Structured mission packets, standing orders,
  rendezvous points and couriers let workers stay busy between meetings with the commander.
- **Test without the whole game.** Unit tests and a fast abstract simulator (SimBody) for minds;
  scenario runs from checkpoints on real servers for skills; many runs in parallel; one dashboard
  (Mission Control) for all of them.
- **Stack:** Mineflayer bodies (not Baritone clients: one process runs the whole team), TypeScript
  - zod contracts so five lanes can work in parallel, Paper servers controlled over RCON, our own
    LLM gateway with record/replay, SQLite memory, Vitest.
- **De-risk the End first.** Six one-day spikes in week 1 answer whether a Mineflayer bot can
  damage the dragon, shoot crystals, track eyes of ender, travel through portals and barter.
