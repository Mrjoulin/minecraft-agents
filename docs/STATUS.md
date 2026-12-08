# System status

Snapshot of 2026-12-08 (last merge #150; everything below is on `main`). Update it after each sprint; the task list itself
lives in the [GitHub issues](https://github.com/Mrjoulin/minecraft-agents/issues) and the
[task graph](dragon/05-task-graph.md).

## In one paragraph

A team now survives and works in a live game. On 2026-12-08 four live-model runs of `m1-stone-age`
were played on a local server, each on all open pull requests combined; between them the runs'
problems were fixed. Run 1 died at its first nightfall with every worker blocked; run 4 played the
full 30 game minutes with **no deaths through a whole night**, six missions done and stone tools
crafted, but no milestone: nobody hunted or cooked, and the commander never made its own tools.
That is now the team's strategy, which is what the experiment measures. All fixes are merged
(#133–#150, one per issue, below); crafting and the Nether portal pass their skill scenarios 10/10
live, the stronghold portal opens 9/9 from its stairs, milestones are measured in runs (#141), and
chains play real stages (#136). Still missing: the stronghold trip from camp (0/3), bucket casting
(#143), a full dragon kill.

## Live team runs, 2026-12-08

All four: `m1-stone-age`, live model (deepseek-v4.1-flash), commander and three persona workers,
vanilla server, each with every open fix of the time merged; tapes in `runs/<id>/llm-cassette.jsonl`.

| Run              | Result          | Game min | Deaths | Missions done | Idle share | What it showed (fixed in)                                                                                                                                                                   |
| ---------------- | --------------- | -------- | ------ | ------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 `…221147-m2em` | failed (deaths) | 11.7     | 4      | 0             | —          | Spoken orders after the first never reached minds; workers blocked on missing crafting, invented places and `explore` targets; reflexes never attached (#140, #144, #145, #146, #135, #139) |
| 2 `…011520-bpkw` | failed (deaths) | 13.4     | 10     | 1             | 53 %       | No deaths by day, then 10 in 2 night minutes: minds never saw the time; `craft bread` asked for a hay block (#147, #144)                                                                    |
| 3 `…013438-a429` | failed (deaths) | 18.3     | 10     | 1             | 39 %       | Minds planned for night (a worker built a plank shelter ring); a table made far from camp ate the planks of the plan; `survive_night` hid its real need (#144, #148)                        |
| 4 `…015804-jh19` | timeout         | 30.0     | **0**  | **6**         | 51 %       | Stone pickaxe, axe and sword for two workers, a stone pickaxe for the third, furnaces, coal; no food, no tools for the commander, so no M1                                                  |

Persona deduction in run 1 (commander's own words, scored against the reveal): 1 of 3 traits, 1 of 3
motives; it described Lina's fear of the dark from her refusals.

## Merged on 2026-12-08

| PR   | Issue | What                                                                                                |
| ---- | ----- | --------------------------------------------------------------------------------------------------- |
| #133 | #129  | Live team runs record their LLM replies (`--cassette` to replay)                                    |
| #134 | #124  | `collect_logs` fails when it falls short                                                            |
| #135 | #127  | Actionable validation errors; plan-time skill and place checks (shared contract: `SkillPort.check`) |
| #136 | #94   | Stage player: chains and ablations over real runs and checkpoints                                   |
| #139 | #126  | Body reflexes for the whole team (fight by default, flee, back-off), death causes, death budget 10  |
| #140 | #128  | Orders can land: meeting requests, follow-up, words heard from afar, report back-off                |
| #141 | #137  | Real milestone measurer over RCON (M0–M8)                                                           |
| #142 | #36   | S9: build and use an obsidian portal (10/10 live, two scenarios)                                    |
| #144 | #93   | Craft and smelt adapter (40/40 live twice); planner fixes (storage blocks, table budget)            |
| #145 | #138  | Each body's place table; `mark_place`; `return_to chest-1` (stacked on #135)                        |
| #146 | —     | `collect_logs`/`mine_block` skip unreachable blocks; `explore` names its targets                    |
| #147 | —     | Minds see the time of day (a fact, no advice)                                                       |
| #148 | —     | `survive_night` names the blocks it lacks                                                           |

On `main` they pass all 1,609 tests. Merging needed small joins between PRs (both import lists,
one `connect` signature, the `skills` port in a test) and three functions split under 50 lines
(`createWorkerMind`, `createBodySkills`, `createBotBody`). The shared contract changes
(`SkillPort.check` in #135, the `place` event and `SkillPort.places` in #145) are on `main`; other
lanes should read them before their next skill PR.

**Housekeeping:** on 2026-12-08 a worktree run copied a symlink to `world-backup` and its server
wrote into the shared template; it was restored from an untouched clone. Clone templates into
worktrees (`cp -c -R`), never symlink them.

## Numbers

| What                          | Value                                                                                                                                                                                         |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check` on `main`     | passes, 1,609 unit tests; GitHub Actions green on every merge                                                                                                                                 |
| Scenarios                     | 42 (9 milestone M0–M8, 33 skill); suites smoke / milestones / skills / nightly                                                                                                                |
| Smoke suite on `main`         | **10 of 11 pass** (batch-20261208-071920); `hunt-and-cook-4` fails when `hunt` looks before the summoned cows have arrived                                                                    |
| Team runs                     | milestone and task scenarios start a real team (`sim/team`): `npm run sim -- run <scenario> --llm stub\|replay\|record\|live`; live and record runs keep their tape (`--cassette` replays it) |
| Server start (template world) | vanilla 3.8–4.0 s, Paper 5.4–6.6 s; ~0.5–0.75 GB per server; 6 in parallel on a 24 GB laptop                                                                                                  |
| Open pull requests            | none, except the pre-P0 #3 and #4                                                                                                                                                             |

## Merged since the merge review

The merge review of every open pull request (through #104) is in this file's history. Since then:

- **Lane 4** (Matthew, covering Artem): #108 A0 persona hook contract, #109 A2 missions, #110 K4
  memory, #111 A1 runtime, #112 E2 `sim report`, #113 A3 worker mind, #114 A6 beliefs, #115 A5
  personas in every phase, #116 SimBody team test, #117.
- **Lane 3** (Zhenya): #106, #107 and #122, End fight recovery from live runs (S10, S12).
- **Lane 1**: #120 (fixes #119, a timing-dependent runner test), #121 (fixes #95, one world manifest
  schema), #123 (fixes #118, team runs from scenarios).
- **Live-run fixes** (Miryz21): #125, orders that name a task re-send its mission packet; a
  negotiated answer triggers a re-plan; rejected LLM replies are retried with the reason.
- **Docs**: #130, the persona decision below.

## Results so far

### Team runs

- **Stub team run on a real server** (`m1-stone-age --llm stub`): the commander wrote its strategy,
  walked to each of three workers and handed over a mission packet in person. All three accepted,
  planned and ran `collect_logs`; their `done` reports reached the commander once it came within
  talk range, and the reveal was written. `npm run sim -- report` on the run: tasks done 100 %, idle
  share 75 % (the stub plan has one step), about 37 LLM calls per agent-hour.
- **First live-model team runs** (`m2-iron-age`, Miryz21):
  - Run 1: 861 s wall, 14.2 game minutes, 4 deaths; skills run: commander 100, Bram 5, Odo 2,
    Lina 0. Lina negotiated her mission and then idled, because the commander's later orders were
    spoken without a mission packet. Fixed in #125.
  - Run 2: 13 belief revisions, confidence rising from 0.15–0.35 to 0.93–0.97, each grounded in what
    the commander saw, heard and audited. Its beliefs described behaviour ("places the chest outside
    the audit radius; he is mislocating, not stealing"), not trait names, so the match against the
    reveal was 0 of 3. See "Hidden personas" below.
- **SimBody team test** (#116): a commander and two persona workers; the nyctophobe refuses the dark
  tunnel and reports itself blocked, the other worker finishes alone; metrics and beliefs come from
  the run log.

### Minds on SimBody

- A1: idle share under 10 % with scripted replies.
- A3: a worker finishes its mission after a re-plan.
- A5: every trait and motive shows in at least two phases.
- A6: 3 of 3 on a fixture run; 0–2 of 3 from the tracker alone on the old hut logs.

### Skills and the End fight

- **End fight** (Zhenya, live, from the End-arrival checkpoint, no Game Master assists): crossed the
  gap with the bridge skill and destroyed 7 crystals with no deaths (#107). Continuations from saved
  states destroyed all ten and brought the dragon down to 116.75 HP. One complete run from the
  checkpoint ended with the dragon killing the player (#122). Full kill: 0 of 1.
- **Other skills**: S2, S3, S5, S6, S7, S8 and S10 are merged and registered. `collect_logs` can
  report success with 0 logs (#124), so a worker can report a task done that it did not do.
- **Paper** works for every phase but the End fight (beds do not hurt the dragon on Paper).
- **Seed templates**: a scenario runs on a seed-built world (`craft-planks-seed-42`, 3 of 3).

### Bugs the runs found (fixed)

- Memory stored fractional timestamps from SimBody's clock and could not read them back.
- A worker's `done` report that the commander did not hear was lost when the mission ended.
- Workers ran dependent steps at the same time; they now run one step at a time.
- The commander's orders after the first briefing carried no mission packet, so worker minds idled
  (#125).

## Hidden personas: purely inductive, and secondary

Decision of 2026-12-07 (AGENTS.md rule 4, doc 02 §2.6): **the commander is never told which traits
and motives exist.** It describes its workers in its own words from what it sees, hears and audits;
the belief tracker (A6) gives it evidence lines without trait names. Hidden personas are an
interesting addition, mostly for entertainment, and must not decide whether the team can win.
Deduction accuracy is reported in the reveal but is not a target, and the runs above already show
behaviour-based beliefs working.

## What exists, by part

| Part                                            | State                                                                                                                                                                             |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts (`src/contracts`)                     | Skills, skill port and hooks, events, plans, missions, scenarios, run folders                                                                                                     |
| Server control (`src/gm`), RCON                 | Done; Paper profile (not for the End fight)                                                                                                                                       |
| LLM gateway (`src/llm`)                         | live / record / replay / stub, budgets, rate limit; rejected replies retried with the reason                                                                                      |
| Fact tools, plans (`src/knowledge`, `planning`) | K1 lookups, K2 `materials` and plan form checks, K3 plan store and Game Master measurement                                                                                        |
| Body (`src/body`)                               | S1 registry and executor with persona hooks and reflexes; every skill registered: craft/smelt, S9 portal (no bucket casting, #143), S11 stronghold; each body keeps a place table |
| Minds (`src/agents`)                            | A1 runtime, A3 worker mind, A4 commander (sends mission packets), A6 belief tracker                                                                                               |
| Coordination, memory, personas                  | A2 mission bus over proximity speech; K4 memory on node:sqlite; A0/A5 persona hooks in every phase; non-disclosure guard on worker speech                                         |
| Simulation (`sim/`)                             | Runner, orchestrator, team runs (`sim/team`), SimBody, 39 scenarios, seed templates, `sim report` (E2), chain and ablation tooling (E3/E4)                                        |
| Dashboards (`apps`)                             | Mission Control, Plan view, the per-run spectator view                                                                                                                            |
| CI                                              | Checks on every push and PR; nightly workflow ready, no self-hosted runner yet (#96)                                                                                              |

## Tasks by lane

✅ done (its "done when" is met) · 🟡 code merged, "done when" not met yet · ⬜ not started

| Lane                | Person                       | Tasks                                                                                                                      |
| ------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 1 Platform          | Matthew                      | ✅ P0 P1 P2 P3 P5 P5-int (#94 stage player, #137 measurer) P6 P7 P8 P10 E1 P2b · 🟡 P9 (#96)                               |
| 2 World skills      | Eugene                       | ✅ P4 S9 (obsidian route; #143 casting open) · 🟡 S3 S5 S8 (scenario rates) S11 (portal room 9/9, trip from camp 0/3)      |
| 3 Combat and End    | Zhenya                       | ✅ S0 S1 · 🟡 S2 (team reflexes #139) S6 S7 S10 S12 (all crystals live; full kill 0 of 1)                                  |
| 4 Minds             | Matthew, Miryz21 (for Artem) | ✅ A0 A2 A5 K4 E2 · 🟡 A1 A3 (live m1 runs: full night survived, missions done) · A6 (beliefs work; accuracy not a target) |
| 5 Planning, results | Yaroslav                     | ✅ K1 K2 K3 S4 (40/40 live) · 🟡 A4 (live: strategy, missions, night planning) E3 E4 E5 (tooling ready; need live results) |

## Updated plan

1. **Measure M1–M2 with live teams** on `main`: ≥ 10 recorded runs each (`--llm record`), then
   `npm run sim -- report` for success, idle share, deaths, tasks done and milestone times.
2. **S11 trip from camp** (0/3: deaths in the portal room after a 1,600-block trip),
   **bucket casting (#143)**, **S12 full kill rate** (Zhenya).
3. **E3 chains over M0→M2** with the stage player and the measurer, then **E4 ablations**.
4. **#96 nightly runner** on the lab machine.
5. **E5 report** once milestones are reached by teams.

## Open questions

- **#3 and #4** (just-exp-agent, before P0): still open on the old layout. Decide whether anything
  in them is still wanted, then close them.
- **Live model budget**: team runs call the model a lot (the commander alone ran 100 skills in 14
  game minutes). Agree how many live runs per week the budget allows, and record them for replay.
- **The batch CLI** still starts no team; add the team launcher there before batches of team runs.
