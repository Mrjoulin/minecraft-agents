# System status

Snapshot of 2026-12-07, evening (last merge #130). Update it after each sprint; the task list itself
lives in the [GitHub issues](https://github.com/Mrjoulin/minecraft-agents/issues) and the
[task graph](dragon/05-task-graph.md).

## In one paragraph

Every lane's core is on `main`, and the whole system now runs as a team. A scenario starts a
commander and its workers on a real server. The commander writes its own strategy and hands out
missions in person. Workers plan their own steps and act through registered skills with their hidden
personas in effect; they remember and report back, and the run is measured and reported. The first
live-model team runs (M2, iron age) worked end to end and showed the next problems: workers stall on
missing skills (crafting has no Mineflayer adapter yet, #93) and stalled on orders without a mission
packet (fixed in #125). Lane 2 still has the Nether portal and the stronghold to write. The End fight
has destroyed all ten crystals in live runs but has not yet killed the dragon in one go. No
milestone is reached by a team on its own yet.

## Numbers

| What                          | Value                                                                                                                                                                                                                             |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check` on `main`     | passes, 1,311 unit tests; GitHub Actions green on every merge                                                                                                                                                                     |
| Scenarios                     | 39 (9 milestone M0–M8, 30 skill); suites smoke / milestones / skills / nightly                                                                                                                                                    |
| Smoke suite on `main`         | **7 of 11 pass** (craft-planks, collect-logs-8, go-to-80-blocks, mine-cobblestone-16, zombies-1v3, bow-near-targets, eat-when-hungry); 3 wait for #93 (`craft`, `smelt`); the S9 portal scenario passes 10 of 10 on the S9 branch |
| Team runs                     | milestone and task scenarios start a real team (`sim/team`, #123): `npm run sim -- run <scenario> --llm stub\|replay\|record\|live`                                                                                               |
| Server start (template world) | vanilla 3.8–4.0 s, Paper 5.4–6.6 s; ~0.5–0.75 GB per server; 6 in parallel on a 24 GB laptop                                                                                                                                      |
| Open pull requests            | none, except the pre-P0 #3 and #4                                                                                                                                                                                                 |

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

| Part                                            | State                                                                                                                                                                                                      |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts (`src/contracts`)                     | Skills, skill port and hooks, events, plans, missions, scenarios, run folders                                                                                                                              |
| Server control (`src/gm`), RCON                 | Done; Paper profile (not for the End fight)                                                                                                                                                                |
| LLM gateway (`src/llm`)                         | live / record / replay / stub, budgets, rate limit; rejected replies retried with the reason                                                                                                               |
| Fact tools, plans (`src/knowledge`, `planning`) | K1 lookups, K2 `materials` and plan form checks, K3 plan store and Game Master measurement                                                                                                                 |
| Body (`src/body`)                               | S1 registry and executor with persona hooks; every merged skill registered except craft/smelt (#93); S9 `build_portal_obsidian` and `use_portal` on the S9 branch (no bucket casting yet); S11 not written |
| Minds (`src/agents`)                            | A1 runtime, A3 worker mind, A4 commander (sends mission packets), A6 belief tracker                                                                                                                        |
| Coordination, memory, personas                  | A2 mission bus over proximity speech; K4 memory on node:sqlite; A0/A5 persona hooks in every phase; non-disclosure guard on worker speech                                                                  |
| Simulation (`sim/`)                             | Runner, orchestrator, team runs (`sim/team`), SimBody, 39 scenarios, seed templates, `sim report` (E2), chain and ablation tooling (E3/E4)                                                                 |
| Dashboards (`apps`)                             | Mission Control, Plan view, the per-run spectator view                                                                                                                                                     |
| CI                                              | Checks on every push and PR; nightly workflow ready, no self-hosted runner yet (#96)                                                                                                                       |

## Tasks by lane

✅ done (its "done when" is met) · 🟡 code merged, "done when" not met yet · ⬜ not started

| Lane                | Person                       | Tasks                                                                                       |
| ------------------- | ---------------------------- | ------------------------------------------------------------------------------------------- |
| 1 Platform          | Matthew                      | ✅ P0 P1 P2 P3 P5 P6 P7 P8 P10 E1 P2b · 🟡 P9 (#96) · next: #94 stage player                |
| 2 World skills      | Eugene                       | ✅ P4 · 🟡 S3 S5 S8 (scenario rates; #124) · 🟡 S9 (obsidian route, 20 of 20) · ⬜ S11      |
| 3 Combat and End    | Zhenya                       | ✅ S0 S1 · 🟡 S2 S6 S7 S10 S12 (all crystals live; full kill 0 of 1)                        |
| 4 Minds             | Matthew, Miryz21 (for Artem) | ✅ A0 A2 A5 K4 E2 · 🟡 A1 A3 (live runs started) · A6 (beliefs work; accuracy not a target) |
| 5 Planning, results | Yaroslav                     | ✅ K1 K2 K3 · 🟡 S4 (#93) A4 (live: strategy and missions work) E3 E4 (#94) E5              |

## Updated plan

1. **#93 craft/smelt adapter (Yaroslav)**, now the most important task: live team runs need crafting
   for every early milestone, and it unblocks three smoke scenarios.
2. **#124 `collect_logs` with 0 logs (Eugene)**, so that reported progress means something.
3. **#94 stage player (Matthew)**: chained runs and ablations over real scenarios and checkpoints.
4. **Live team runs on M1–M2**, recorded (`--llm record`) so they can be replayed while developing,
   and measured with `npm run sim -- report` (idle share, revisions, report accuracy, deaths).
5. **S9 portal and S11 stronghold (Eugene)**, **S12 full kill rate (Zhenya)**.
6. **#96 nightly runner** on the lab machine, so smoke and chain reports arrive every morning.
7. **E3 chains, E4 ablations, E5 report** once milestones are reached by teams.

## Open questions

- **#3 and #4** (just-exp-agent, before P0): still open on the old layout. Decide whether anything
  in them is still wanted, then close them.
- **Live model budget**: team runs call the model a lot (the commander alone ran 100 skills in 14
  game minutes). Agree how many live runs per week the budget allows, and record them for replay.
- **The batch CLI** still starts no team; add the team launcher there before batches of team runs.
