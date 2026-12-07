# System status

Snapshot of 2026-12-07, after the merge review of every open pull request (last merge #104). Update it after each sprint; the task list itself lives in the
[GitHub issues](https://github.com/Mrjoulin/minecraft-agents/issues) and the
[task graph](dragon/05-task-graph.md).

## In one paragraph

The platform for testing is complete: scenarios run from files on their own servers, many at once,
from checkpoints, on vanilla or Paper, and Mission Control and the Plan view show them live. Most
body skills for the combat, Nether and End phases exist, the commander mind and the plan tools exist,
and the evaluation tooling exists, and lane 2 has mining, navigation and food. **What is missing is
the middle of the system on `main`**: craft and smelt have no Mineflayer adapter yet, lane 2 still has
the Nether portal and the stronghold to write, and lane 4 (agent runtime, missions, worker mind,
memory, personas in skills, beliefs, reports) is written and tested but waits in pull requests #108–#116
(Matthew covered it, since Artem is busy). Until those land, no team run can play a milestone, and
every success rate in the final report is 0 %.

## Numbers

| What                          | Value                                                                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run check` on `main`     | passes, 1,173 unit tests                                                                                                                                                                                     |
| GitHub Actions on `main`      | green on every merge                                                                                                                                                                                         |
| Scenarios                     | 38 (9 milestone M0–M8, 29 skill), suites smoke / milestones / skills / nightly                                                                                                                               |
| Smoke suite on `main`         | **7 of 11 pass** (craft-planks, collect-logs-8, go-to-80-blocks, mine-cobblestone-16, zombies-1v3, bow-near-targets, eat-when-hungry); 3 wait for #93 (`craft`, `smelt`), 1 for S9 (`build_portal_obsidian`) |
| Server start (template world) | vanilla 3.8–4.0 s, Paper 5.4–6.6 s; ~0.5–0.75 GB per server; 6 in parallel on a 24 GB laptop                                                                                                                 |
| Open pull requests            | lane 4: #108–#116 (merge in that order); the pre-P0 #3 and #4                                                                                                                                                |

## The merge review (2026-12-07)

All 29 open pull requests except the two pre-P0 ones (#3, #4: old layout, cannot merge; see
"Open questions") were reviewed and resolved:

- **Merged in order**: S1 group (#63, #62, #83, #64); skills (#66 S2, #68 S6, #67 S7, #69 and #85
  S12, #71, #84, #86 S10, #87 blaze arguments); lane 5 (#65, #55 K2, #56 K3, #57 S4, #58 A4, #59 E3,
  #60 E4, #61 E5); P4 (#89); #91 (End skills registered, opened during the review); then lane 2's
  #99 S3 mining, #100 S5 navigation, #101 S8 food and wool, and Zhenya's #102 (End fight recovery) and #104 (registers the survival, combat, bow and Nether
  skills; closes #92). `main` was merged into each branch first, conflicts resolved on the
  branch, `npm run check` run, then the PR merged.
- **Changed on a contributor's branch**: #101 registered its own `eat`; the registry refuses duplicate
  names and S2 owns eating (`skills/survival/eat.ts` skips unsafe foods and picks by hunger), so
  the food module's `eat` was removed before merging.
- **Declined**: #82 (lane 1's runner-to-registry wiring) in favour of Zhenya's #83, which does the
  same with less code on top of #62's `hasSkill`/`executeSkill`. #88 was replaced earlier by #90.
- **Conflicts resolved**:
  - `src/body/index.ts` (every skill PR adds exports): kept all exports.
  - `bow-targets-20-40.ts`: took S7's rewrite, which already waits for its targets; it replaces
    the smaller fix from #90.
  - Yaroslav's Windows test fix appeared in eight PRs. It merged once with #65; the other seven
    took `main`'s copy.
  - `src/planning/index.ts`: K2 and K3 exports combined.
  - `package.json`: the `chain`, `experiments` and `sim` scripts combined.
  - `eslint.config.js`: `sim/chains` and `sim/experiments` may both print.
- **Experiment rules checked** in the commander (#58): the strategy prompt gives the goal, the
  commander's own beliefs, audits, observations and what it heard, plus reply-format limits; no phase
  list, item counts or order of work. `HUT_BRIEF` is gone from the prompts.

## What exists, by part

| Part                                         | State                                                                                                                                                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts (`src/contracts`)                  | Skills, events, plans, missions, scenarios, run folders. Stable                                                                                                                                      |
| Server control (`src/gm`), RCON              | Done. Paper profile done; Paper is **not** for the End fight (beds do not hurt the dragon on Paper)                                                                                                  |
| LLM gateway (`src/llm`)                      | Done: live / record / replay / stub, budgets, rate limit                                                                                                                                             |
| Fact tools (`src/knowledge`)                 | K1 lookups and K2 `materials`; plan form checks in `src/planning`                                                                                                                                    |
| Plan store and measurement                   | K3: versioned store, diffs, `doneWhen` evaluation by the Game Master (`src/gm/measure`), stall watchdog                                                                                              |
| Body runtime (`src/body`)                    | S1 registry, cancellable executor, priority chains. **Every merged skill is registered except craft/smelt (#93)**                                                                                    |
| Skills written                               | S2 survival, S3 mining, S4 craft/smelt (no Mineflayer adapter yet), S5 navigation, S6 melee, S7 bow, S8 food and wool, S10 barter / fortress / blaze / enderman, S12 crystals / perch / dragon fight |
| Skills missing                               | S9 Nether portal, S11 stronghold (lane 2)                                                                                                                                                            |
| Minds (`src/agents`)                         | A4 commander 2.0 on `main`. In PRs: A1 runtime (#111), A2 missions (#109), A3 worker mind (#113), A6 beliefs (#114); a SimBody team test (#116) runs a commander and two persona workers end to end  |
| Memory, personas in skills                   | In PRs: K4 memory on node:sqlite (#110), A0 persona hook contract (#108), A5 personas in every phase (#115); E2 `sim report` (#112)                                                                  |
| Scenario runner, orchestrator (`sim/runner`) | Done: runs, checkpoints, requests, batches in parallel, skill calls through the registry                                                                                                             |
| Scenarios (`sim/scenarios`), kits, places    | 38 scenarios; local world places checked; P4 seed templates (seed-42, seed-777)                                                                                                                      |
| SimBody (`sim/simbody`)                      | Done; skill shapes follow the real skills; a scripted team reaches M8 in ms                                                                                                                          |
| Dashboards (`apps`)                          | Mission Control and Plan view done; the per-run spectator dashboard from the prototype                                                                                                               |
| Evaluation (`sim/chains`, `sim/experiments`) | Tooling done; stage players are still Game Master assists, so all rates are 0 %                                                                                                                      |
| CI                                           | Checks on every push and PR; nightly workflow ready, **no self-hosted runner registered**                                                                                                            |

## Tasks by lane

✅ done (its "done when" is met) · 🟡 code merged, "done when" not met yet · ⬜ not started

| Lane                | Person                   | Tasks                                                                             |
| ------------------- | ------------------------ | --------------------------------------------------------------------------------- |
| 1 Platform          | Matthew                  | ✅ P0 P1 P2 P3 P5 P6 P7 P8 P10 E1 P2b · 🟡 P9 (nightly runner, #96)               |
| 2 World skills      | Eugene                   | ✅ P4 · 🟡 S3 S5 S8 (scenario rates) · ⬜ S9 S11                                  |
| 3 Combat and End    | Zhenya                   | ✅ S0 S1 · 🟡 S2 S6 S7 S10 S12 (registered; scenario rates next)                  |
| 4 Minds             | Matthew (covering Artem) | 🟡 A0 A1 A2 A3 A5 A6 K4 E2, all in PRs #108–#116                                  |
| 5 Planning, results | Yaroslav                 | ✅ K1 K2 K3 · 🟡 S4 (adapter #93) A4 (needs A1–A3) E3 E4 (#94) E5 (needs results) |

New integration issues from this review: #92 register merged skills (lane 3, done by #104), #93 craft/smelt
adapter (lane 5), #94 stage player for chains and experiments (lane 1), #95 one world manifest
schema (lane 1 with lane 2), #96 nightly runner (lane 1, needs the lab machine).

## Updated plan

The critical path is now **minds and world skills**, not the platform. In order:

1. **This week, small and unblocking**
   - ✅ #92 done by #104: the smoke suite went from 4/11 to 7/11.
   - #93 craft/smelt adapter (Yaroslav). It unblocks three more smoke scenarios (craft-stone-tools,
     smelt-iron, hunt-and-cook-4); the last one needs S9 (`build_portal_obsidian`).
   - #96 nightly runner (Matthew, on the lab machine).
   - #95 one manifest schema (Matthew with Eugene).
2. **Merge lane 4** (#108 → #116, in order; #111 conflicts with #108 in `src/body/create-body.ts` —
   keep both changes, as #113 does). What each needs after merging:
   - A1, A3: the live measurement (idle share < 10 %, workers finishing M1–M2 missions) needs a live
     model; on SimBody with scripted replies both are met.
   - A6: 3/3 on a fixture run, but the tracker alone reaches 0–2/3 on the old hut logs; measure the
     commander with its evidence lines in a live run.
   - Wiring: a CLI that starts a team (A4 commander + A3 workers + K4 memory + A0/A5 hooks + a guarded
     `say`) on a scenario, so milestone scenarios stop ending with "team runs need the agent runtime".
3. **Lane 2 skills (Eugene)**: S3, S5 and S8 are merged; measure their scenarios (iron-from-surface-12,
   trip-1000-and-back, shear-wool-4-beds) over 10 runs, then S9 portal and S11 stronghold. Lane 1 can
   help, since the platform is done.
4. **Measure**: each skill PR from now on reports its scenario success rate from
   `npm run sim -- batch` over ≥ 10 runs; the nightly smoke report becomes the morning check.
5. **First team runs** once lane 4 is merged and wired, and the M0–M2 skills exist: M0–M2 milestone scenarios with the
   commander from A4, then #94 to chain them (E3), then E4 ablations and the E5 report.

## Open questions

- **#3 and #4** (just-exp-agent, before P0): still open, on the old layout. Decide whether anything
  in them is still wanted (note it on the matching task), then close them.
- **Lane 4**: Matthew covers it while Artem is busy; the team-run wiring is the next lane 4 step.
- **Paper**: used for every phase except the End fight. If Paper is needed there, find out why beds
  do not hurt the dragon on Paper first (S0 report, "Bed damage on Paper").
