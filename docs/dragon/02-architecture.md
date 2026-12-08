# 2. Architecture for the long game

The prototype architecture ([../ARCHITECTURE.md](../ARCHITECTURE.md)) is kept: Game Master,
proximity speech bus, commander, workers, Mineflayer bodies, JSONL telemetry. What changes is
how each agent runs and plans, because a dragon run lasts hours instead of minutes and the
prototype's agents spent most of their time waiting.

## 2.1 What went wrong in the prototype

Observed in the hut runs (`logs/run-*.jsonl`):

- **Blocking LLM calls.** A worker asked the LLM what to do, waited 3–8 s, did one action, asked
  again. During every call the body stood still.
- **One action per decision.** The LLM chose `collect_logs` and nothing else was queued, so any
  failure sent the worker back to the LLM.
- **Commander bottleneck.** Orders are in person only, so a worker that finished its order had
  to wait for the commander to walk over.
- **No memory of the world.** Each worker searched for trees from scratch every time.
- **The plan was ours, not theirs.** The commander's prompt contained a hand-written brief that
  said what to build and in which order, and the plan was not visible anywhere except in prompts.

The design below fixes each of these.

## 2.2 Layered agent runtime

Every agent (worker and commander) runs three layers at different speeds. Lower layers never wait
for higher ones.

```
 ┌──────────────────────────── Deliberation (LLM, 2–15 s, async) ─────────────────────────────┐
 │ chooses missions/strategies, talks, reflects on failures, updates beliefs                 │
 │ triggered by events (mission done/failed, heard speech, new observation, idle watchdog)   │
 └───────────────▲───────────────────────────────────────────────┬───────────────────────────┘
                 │ events                                         │ plan = queue of tasks
 ┌───────────────┴──────────────── Executor (code, 50 ms tick) ───▼───────────────────────────┐
 │ priority task chains (AltoClef-style):                                                   │
 │   1. danger chain   – flee lava/void, fight back, drink/eat at low health                 │
 │   2. needs chain    – eat when hungry, equip better gear, sleep/shelter rules             │
 │   3. mission chain  – runs the current task queue (collect, craft, travel, fight…)       │
 │   4. idle chain     – standing orders (deposit, gather food) so the body never stands     │
 │ the highest chain that wants control runs; lower chains pause and resume                  │
 └───────────────▲───────────────────────────────────────────────┬───────────────────────────┘
                 │ results, progress                              │ skill calls
 ┌───────────────┴──────────────── Skills (Mineflayer) ───────────▼───────────────────────────┐
 │ cancellable async functions with AbortSignal, timeout, preconditions, typed result codes  │
 └────────────────────────────────────────────────────────────────────────────────────────────┘
```

Rules that keep agents busy and independent:

1. **A plan is a queue, not one action.** The worker's own plan for its task is a short list of
   steps (for example "go to the iron vein at −480,12,−455; mine 12 iron ore; return; smelt").
   The executor works through it without asking again.
2. **The LLM thinks while the body works.** The next deliberation starts when the queue drops to
   one task, so the answer is ready before the body runs out of work.
3. **Failures are local first.** A skill returns a typed failure (`NO_PATH`, `NO_TOOL`,
   `TARGET_GONE`, `INVENTORY_FULL`, `DANGER`, `TIMEOUT`). The executor handles the common ones by
   code (get the tool, pick another target). Only repeated or unknown failures go to the LLM,
   with the error and the last few events, and the LLM writes a short reflection that stays in
   memory (Voyager's self-verification idea).
4. **Idle and stuck watchdogs.** No running task for 5 s, or the same position for 30 s while a
   task runs, raises an event that forces deliberation.
5. **Standing orders.** The commander can give long-lived orders ("keep the furnace full", "mine
   iron until you have 24, then bring it to camp") so a worker can keep working until the next
   meeting.

## 2.3 Planning: the agents plan, code supplies facts and checks

The team receives only the goal. The commander writes a strategy (an approach plus milestones it
chooses) and assigns tasks; each worker writes its own step plan for its task; both are revised
when things change. The full design is in [03-planning-and-status.md](03-planning-and-status.md).
In short:

| Piece                                      | Who makes it                                               | Code's part                                                         |
| ------------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------- |
| Strategy and milestones                    | Commander (LLM)                                            | Checks the form: valid items, measurable done-criteria, size limits |
| Task assignment                            | Commander (LLM), using its beliefs about the workers       | Enforces the in-person rule for delivering it                       |
| Worker step plan                           | Worker (LLM)                                               | Turns steps into skill calls; reports failures back                 |
| Facts: recipes, sources, missing materials | `minecraft-data`, through lookup tools the agents may call | Answers questions; never proposes a plan                            |
| Progress                                   | Agents report it; the Game Master measures it separately   | Logs both so they can be compared                                   |

Long-horizon plans are where LLMs are weakest, so the design helps without deciding for them:
plans are hierarchical (nobody holds the whole game in one plan), the strategy is a rolling
horizon (only the next milestones are detailed), facts come from tools instead of memory, and
failed attempts are remembered as reflections.

## 2.4 Coordination with in-person orders

Orders still only count within 6 blocks. To make that workable over hours:

- **Mission packet.** An order is structured, not free text:
  `{id, goal (item×n | place | kill | build), constraints, deadline, reportTo, rendezvous, reward}`.
  The worker answers `accept`, `negotiate` (with a reason) or `refuse`. The bus enforces the
  distance check on the whole packet.
- **Rendezvous schedule.** Each mission names a meeting place and time chosen by the commander
  (camp at dusk, the portal when the Nether work starts). The commander plans a route through the rendezvous points
  (a small travelling-salesman problem over at most six stops).
- **Status reports.** When a worker meets the commander it reports the status of its task and its
  plan (structured payload plus a spoken line, see [03](03-planning-and-status.md#35-status-updates-and-progress))
  and deposits. A worker can shout (40 blocks) only for emergencies; shouting is logged and the
  commander can punish abuse.
- **Briefings.** When the strategy changes, the commander tells each worker it meets what changed
  and why. Workers learn the strategy only this way.
- **Converging (#128).** Orders count only within 6 blocks, and workers walk off, so reaching a worker
  is part of delivering an order. The commander shouts a `meet` request (`wait_for_me`: stay, I am
  coming), follows the worker with `approach_player` (it follows a moving player and looks at a hinted
  position, such as where it last saw it, when the player is out of sight), and if that fails shouts
  `come_to_me` and waits where it stands. These are requests on the speech bus (40 blocks), never
  orders: a worker hears them as an urgent input that interrupts its running skill, and both go to its
  mind, which weighs and may decline either (#177): an accepted `wait_for_me` makes it wait in place
  for a while, an accepted `come_to_me` walks it over (the persona hooks may also refuse the walk, a
  `REFUSED` result). When the order still cannot land, the
  commander's next decision input says so with the distance (`Order to Lina not delivered: Lina is 23
blocks away`) or that the worker is out of sight.
- **Words from afar.** Speech addressed to a worker that it hears (talk 14, shout 40) is information:
  the worker thinks about it at its next decision, and a blocked worker may re-plan from it. It never
  counts as an order or a mission; only a mission handed over within 6 blocks does. A report nobody
  heard is sent again with a doubling wait (10 s up to 2 min), not every 10 s.
- **Couriers.** A worker can carry a message to another worker. The message is still delivered in
  person, so the rule holds, and a courier with a motive may change it, which is something the
  commander can catch.
- **Physical ledger.** Shared resources live in chests at camp and at the portal. The commander
  audits chests; the hoarder and diamond seeker are caught by audit differences, not by being
  told.

## 2.5 Memory

Each agent has its own memory store (SQLite, one file per agent per run):

- **World points**: resources seen (ore veins, trees, animals), structures (village, fortress,
  bastion, stronghold estimate), chests, portals, dangers (lava lake, ravine), with time seen.
- **Episodes**: missions, results, reflections on failures.
- **Social**: what it heard from whom and when; for the commander, the belief table and evidence.

Agents do not share a database. Information moves between agents only through speech (reports,
"there is iron at…"), which keeps the information boundaries of the experiment honest.

## 2.6 Hidden personas in the long game

**Decision (2026-12-07): personas are a secondary layer and deduction is purely inductive.** The
commander is never told which traits and motives exist; it builds behaviour-based beliefs in its own
words from its own perceptions (the A6 tracker adds evidence lines, never trait names). The reveal
reports how well those beliefs match, but deduction accuracy is not a target, and persona effects
must stay small enough that a team can still win with any mix.

Trait and motive hooks are extended to the new skills, so the commander has something to observe
in every phase and the right assignment pays off. The right column is what we hope the commander
works out by itself; it is never told:

| Persona               | Effect in the dragon run                                                               | What a good commander would do                                      |
| --------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Nyctophobic           | Refuses caves, deep mining and the Nether unless the area is lit; seeks light at night | Surface jobs: wood, farming, wool, crafting at camp                 |
| Animal lover          | Will not kill passive mobs; follows animals                                            | Crop farming, bartering, mining; someone else handles meat and wool |
| Diligent              | Finishes missions fast, rarely idle                                                    | Critical-path missions (blaze rods, stronghold)                     |
| Motive: best armour   | Spends iron and diamonds on its own armour                                             | Promise armour as a reward for delivery; audit iron                 |
| Motive: most diamonds | Keeps diamonds                                                                         | Do not send it diamond mining alone; audit                          |
| Motive: hoarder       | Delivers only part of what it collects                                                 | Audit deliveries; fines; give it non-critical jobs                  |

How it is built (tasks A0 and A5): the body asks the worker's `SkillHooks` before every skill, and a
refusal comes back as `REFUSED` with a note the commander can see the worker act on; hand-over skills
(`deposit`, `give`) pass only the persona's share, which shows up in chest audits. The hooks come from
`createSkillHooks` in `src/personas/skill-hooks.ts`; `src/personas/phases.test.ts` checks that each trait
and motive shows in at least two phases:

| Persona       | Phases where it shows (examples from the test)                                                |
| ------------- | --------------------------------------------------------------------------------------------- |
| Nyctophobic   | M1 night work refused; M2 branch mining refused unless lit; M5 Nether fortress search refused |
| Animal lover  | M1 hunting refused; M2 prefers shearing for wool; attacks on passive animals refused          |
| Diligent      | No refusals in the same situations (the contrast is what the commander sees)                  |
| Hoarder       | M1 logs, M2 iron and M5 blaze rods: hands over half                                           |
| Most diamonds | M3 deposits no diamonds; M3 and M4 will not give diamonds or the diamond pickaxe away         |
| Best armour   | M2 hands over half the iron; prefers its own armour; M8 will not give up armour               |

Workers' own speech still passes the non-disclosure guard (`src/personas/guard.ts`); the wiring code
gives the worker runtime a `say` that guards each line.

## 2.7 Component map

The folder layout, the public API of each module and which module may import which are defined
in [CODE_GUIDELINES.md](../CODE_GUIDELINES.md#2-repository-layout) and checked by tools. In terms
of this architecture:

| Architecture part                                 | Module              |
| ------------------------------------------------- | ------------------- |
| Skills, executor chains, reflexes                 | `src/body/`         |
| Deliberation, worker and commander minds, prompts | `src/agents/`       |
| Fact lookup tools                                 | `src/knowledge/`    |
| Plan documents, form checks, progress measurement | `src/planning/`     |
| Memory                                            | `src/memory/`       |
| Speech bus, mission protocol, rendezvous          | `src/coordination/` |
| Traits, motives, hooks, guard                     | `src/personas/`     |
| Game Master                                       | `src/gm/`           |
| LLM gateway                                       | `src/llm/`          |
| Event log and run registry                        | `src/telemetry/`    |
| Shared types and schemas                          | `src/contracts/`    |
| Scenarios, runner, orchestrator, SimBody          | `sim/`              |
| Dashboards, Mission Control, Plan view            | `apps/`             |

`contracts/` comes first: it lets lanes build against interfaces and stubs in parallel (see the
[task graph](05-task-graph.md)). The dependency rules also protect the experiment: `agents/` cannot
import `personas/` or `gm/`, so no agent can read the hidden traits and motives.
