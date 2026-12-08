# 3. Planning and status: the agents make the plan

## 3.1 Principle

The team gets one sentence: **"Defeat the Ender Dragon."** Nobody gives it a list of phases, item
counts or an order of work. The commander works out a strategy, splits it into tasks and assigns
them; each worker works out how to do its own task. All of these plans can change during the game.

What the agents do get:

| They get                                                                                                  | They do not get                                                                                                    |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| The goal                                                                                                  | The phases M0–M8 from [01](01-goal-and-game-plan.md#13-milestones-we-measure); those are for our measurements only |
| Their own observations and memory                                                                         | Item counts, routes, or a recommended order                                                                        |
| Lookup tools with game facts (recipes, what drops what, which tool mines what), like a player with a wiki | A planner that computes the plan for them                                                                          |
| What other agents tell them in person                                                                     | Other agents' private plans or memories                                                                            |

The only thing code enforces about a plan is its _form_, so that it can be checked, shown and
measured (3.6). Its _content_ is always the agents' own.

The prototype broke this rule: the hut commander's prompt contained a hand-written brief
(`HUT_BRIEF` in `src/agents/commander.js`) that said which sections to build and how many logs to
keep. That brief is removed in the new design.

## 3.2 Plan hierarchy

```
Goal (given)                    "Defeat the Ender Dragon"
 └─ Strategy (commander)        approach + milestones the commander chose, with done-criteria
     └─ Tasks (commander)       one objective per worker, with owner, deadline, dependencies
         └─ Worker plan         the worker's own steps for its task
             └─ Skill calls     executed by the body (see 04-skills.md)
```

Each level is a versioned document. A sketch of the shapes (the exact schemas are part of the
contracts, task P1):

```jsonc
// Strategy, written by the commander
{
  "version": 4,
  "goal": "Defeat the Ender Dragon",
  "approach": "Iron gear for everyone first, then Nether via a bucket portal (no diamonds); Bram stays on the surface.",
  "milestones": [
    { "id": "m1", "text": "Iron pickaxe and sword for every worker", "doneWhen": { "op": "all", "of": [{ "op": "has", "who": "each_worker", "item": "iron_pickaxe", "count": 1 }, { "op": "has", "who": "each_worker", "item": "iron_sword", "count": 1 }] }, "status": "done" },
    { "id": "m2", "text": "Nether portal at camp", "doneWhen": { "op": "placed", "block": "nether_portal", "near": "camp", "radius": 30 }, "status": "active" },
    { "id": "m3", "text": "Ingredients for 14 eyes of ender", "doneWhen": { "op": "all", "of": [{ "op": "has", "who": "team", "item": "blaze_rod", "count": 7 }, { "op": "has", "who": "team", "item": "ender_pearl", "count": 14 }] }, "status": "planned" }
  ],
  "assumptions": ["Lava pool 40 blocks north of camp is usable for the portal"],
  "risks": ["Lina disappears near animals; do not rely on her for food deliveries"],
  "revision": { "reason": "Diamond search failed twice; switched to bucket portal", "at": "day 2, 14:10" }
}

// Task, part of a mission packet given in person
{ "id": "t17", "milestone": "m2", "owner": "Odo",
  "objective": "Bring 2 buckets of lava and 1 of water to the portal site", "doneWhen": "...",
  "dependsOn": ["t15"], "deadline": "day 2, dusk", "status": "assigned" }

// Worker plan, written by the worker for its task
{ "task": "t17", "version": 2,
  "steps": [
    { "do": "craft bucket ×3", "status": "done" },
    { "do": "go to lava pool north of camp", "status": "running" },
    { "do": "fill 2 lava buckets, 1 water bucket", "status": "todo" },
    { "do": "return to portal site and report", "status": "todo" }
  ],
  "blockers": [], "eta": "6 min",
  "revision": { "reason": "first pool was lava under gravel, unreachable" } }
```

Rules on depth: the strategy is a rolling horizon. The next one or two milestones are detailed;
later ones may be a single line ("deal with the End") and are detailed when they come close.
LLMs are bad at long, detailed plans and good at the next few steps, so this plays to their
strength and keeps revisions cheap.

## 3.3 How plans are made

**Commander: strategy and assignment.** A strategy call gets the goal, the current strategy (if
any), what the commander knows about the team's state (its own observations, reports it has
heard, chest audits), its beliefs about each worker's traits and motives, and the lookup tools.
It returns a new strategy version and the task list. Strategy calls are rare and important, so
they may use a stronger model than routine calls.

Assignment is part of the same call: the commander chooses who gets which task from its beliefs
about the workers. A commander that has worked out that Bram fears the dark should not send him
to the Nether; whether it does is our deduction metric. Tasks are delivered in person as mission
packets ([02-architecture.md](02-architecture.md#24-coordination-with-in-person-orders)); a
worker can accept, negotiate or refuse.

**Worker: plan for the task.** On accepting a task, the worker's deliberation makes a step plan
using the lookup tools and its memory ("I saw iron at −480,12,−455"). The executor turns steps
into skill calls. When a step fails, the worker re-plans the steps itself; only when the task as a
whole is impossible or blocked does it go back to the commander.

**Lookup tools** (facts, not plans; task K1–K2):

| Tool                            | Answers                                                                          |
| ------------------------------- | -------------------------------------------------------------------------------- |
| `recipe(item)`                  | Ingredients and whether a crafting table or furnace is needed                    |
| `sources(item)`                 | Every way to get it: craft, smelt, mine (with tool tier), mob drop, barter, loot |
| `materials(item, n, inventory)` | Raw materials still missing for n of an item, given an inventory                 |
| `memory(query)`                 | The agent's own remembered places, events and what it was told                   |
| `check_plan(plan)`              | Whether a draft plan is well-formed (3.6), before it is committed                |

An ablation (E4) runs the same scenarios with and without the fact tools, so we know how much of
the team's success comes from them rather than from the model's own Minecraft knowledge.

## 3.4 When plans change

Plans are not re-made on a timer. They change on triggers, and every change records its reason.

| Level       | Triggers                                                                                                                                                                          | Who decides                                           |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Worker plan | Step failed; target gone; better option seen (closer ore); new information heard; danger                                                                                          | The worker, immediately                               |
| Task        | Worker reports blocked or impossible; deadline missed; worker died or refused                                                                                                     | Commander, at the next meeting or on a shouted report |
| Strategy    | A milestone done or failed; an assumption turned out false (no lava pool, no fortress found); team lost gear; new belief about a worker; no measured progress for 15 game minutes | Commander                                             |

Two guards against thrashing: a strategy revision must name what changed since the last one, and
the commander may not revise the strategy again within 3 game minutes unless the trigger is
critical (death, lost gear, failed milestone). Both limits are settings that E4 can vary.

## 3.5 Status updates and progress

Every task has three views of its progress, and keeping them apart is what makes reports
meaningful:

| View         | Source                                                                      | Who sees it                                |
| ------------ | --------------------------------------------------------------------------- | ------------------------------------------ |
| **Reported** | What the worker says in its status reports                                  | The commander (if in hearing range) and us |
| **Measured** | The Game Master evaluates the task's `doneWhen` against the true game state | Only us; never shown to agents             |
| **Believed** | What the commander currently thinks, from reports, observation and audits   | The commander and us                       |

**Status reports.** A worker reports when it meets the commander, at rendezvous points, when it
finishes or fails a task, and (by shouting, 40 blocks) when something urgent happens. A report is
a spoken line plus a structured payload carried by the speech bus:

```jsonc
{
  "task": "t17",
  "status": "running",
  "progress": "1 of 3 buckets filled",
  "blockers": [],
  "needs": ["flint and steel"],
  "eta": "5 min",
  "planChanged": "moved to a second lava pool",
}
```

The same proximity rules apply: a report shouted far from the commander is lost, a report made
next to another worker is overheard. Reports can be wrong on purpose: a hoarder under-reports what
it collected, a diamond seeker does not mention diamonds. The gap between _reported_ and
_measured_ is evidence for the commander (through audits) and a metric for us.

**Commander briefings.** When the strategy changes, the commander tells the workers it meets what
changed and why. This is the only way workers learn about the strategy, so a worker that missed the
briefing works on the old one until it meets the commander.

## 3.6 What code checks (form, not content)

| Check                                                                                                                                                                                                                        | Why                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Schema: strategy, task, plan and report have the required fields                                                                                                                                                             | So the dashboard and metrics can read them                                     |
| Every `doneWhen` is a structured criterion (`has` for an agent, each worker or the team; `at`, `placed`, `killed`, `in_dimension`, combined with `all` / `any`; schema in `src/contracts/criteria.ts`) or is marked `manual` | So progress can be measured, not only reported                                 |
| Item, block and entity names exist in `minecraft-data`                                                                                                                                                                       | Catches hallucinated items before work starts                                  |
| No dependency cycles among tasks; every task has one owner                                                                                                                                                                   | So the plan can actually run                                                   |
| Worker steps: every step names a skill the body has, with arguments that fit its schema and place names the body can resolve (`SkillPort.check`); the rejection lists the field, the value given and what is accepted        | A step the body would refuse is caught when the plan is submitted, not mid-run |
| Size limits: ≤ 8 active milestones, ≤ 12 steps per worker plan                                                                                                                                                               | Keeps plans readable and prompts short                                         |
| Stall watchdog: no measured progress on any milestone for 15 game minutes                                                                                                                                                    | Forces a strategy review; does not say what to change                          |

A plan that fails a check goes back to the LLM with the error; the Game Master never edits plans.

## 3.7 Seeing the plan

All plan documents and reports are events in the run log (`plan.strategy`, `plan.task`,
`plan.worker`, `plan.report`, `plan.revision`), so every run can be watched live and replayed.
The **Plan view** (task P10), linked from Mission Control and the per-run dashboard, shows:

- **Strategy:** the current approach and milestones with measured status, and the revision history
  as a timeline; each revision shows its reason and a diff against the previous one.
- **Task board:** one card per task with owner, deadline, and the three progress views
  (reported / measured / believed) side by side; gaps are highlighted.
- **Worker plans:** each worker's current steps with the running step highlighted, blockers and
  ETA, and its own revision history.
- **Timeline:** strategy and plan revisions, reports and briefings on one time axis with the
  milestone marks, so it is easy to see what caused each change.

The overlay video pipeline gets a strategy panel as well, so demo videos show the plan next to
speech, thoughts and beliefs.

## 3.8 Risks of letting agents plan

| Risk                                                      | Mitigation                                                                                    |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| The strategy is poor (wrong order, missing an ingredient) | Fact tools; plan checks; stall watchdog; we measure plan quality instead of fixing it by hand |
| Plans thrash                                              | Revision reasons, minimum interval, critical-only exceptions                                  |
| Workers lose the strategy between meetings                | Standing orders in tasks; briefings; a worker can walk to camp to ask                         |
| Long runs fail because one early plan was bad             | Phase checkpoints still let us test later parts of the game on their own                      |

If the agents get stuck at the same point in many runs, that is a result we report and analyse,
not a reason to hard-code the step.
