# Chained runs (E3)

L2 milestone chains and L3 full-run attempts over the measured milestones M0–M8
([01 §1.3](../../docs/dragon/01-goal-and-game-plan.md#13-milestones-we-measure)). Everything in
this folder is Game Master measurement tooling; nothing here reaches an agent.

```bash
npm run chain -- --player scenario --llm stub --stages m0,m1 --budget-game-min 5
```

Plays a chain, stores the chain result under `logs/chains/<chain id>/` and prints the per-milestone
success table over every stored result of that chain — the nightly L2 report. Aggregation never
counts a Game Master assist as success ([05 §5.5.5](../../docs/dragon/05-task-graph.md)): an
assisted stage is an attempt, not a success.

Options (shared with `npm run experiments`, see `player-args.ts`): `--chain dragon-l2|speedrun-l2|skill-smoke`,
`--player assist|scenario`, `--llm stub|replay|record|replay-or-live|live` (default `stub`; `live`
spends money and is for the nightly job), `--port`/`--rcon-port` (a fixed pair; default: a free
pair from 27000–27999), `--flavour`, `--variant <name>` (a variant registered in `sim/variants.ts`,
applied to every stage's team run; unknown names are rejected), `--stages m0,m1` (a restricted chain
gets its own result folder), `--budget-game-min n`. There is no `--worlds`: a chain runs one
continuous world through its checkpoints (a stage's start world is the checkpoint's world folder), so
per-stage world templates cannot be swapped the way a batch swaps them.

## Chains

- **`dragon-l2`** — camp to dead dragon, one stage per measured milestone with generous budgets
  (315 game minutes in total), the nightly L2 run.
- **`speedrun-l2`** — the same measured stages under the speedrun goal's own budget: the stage
  budgets add up to 60 game minutes. The diamonds stage (m3) is left out — the fast route lights
  the portal with buckets, so diamonds are not on its path, and the runner has no stage skipping
  (a stage budget must be positive), so a 0-budget stage would fail the chain instead of being
  skipped.
- **`skill-smoke`** — two skill scenarios through one checkpoint; proves the stage player without a
  team or a measurer.

The L3 attempt is the scenario `sim/scenarios/milestones/full-run.ts`: a new world, empty hands,
the full team, every milestone of M0–M8 measured on the way, passing only when the dragon dies
inside its 60 game minutes (tags `phase:m0`, `suite:milestones`, `suite:nightly`; select it with
`npm run sim -- batch full-run`). An L3 chain run (`npm run experiments`, `--player scenario`)
refuses Game Master assists outright.

## Stage players

A stage player plays one stage from the end state of the previous one (`StagePlayer.play`).

- **`scenario` (`scenario-player.ts`)** — the real one. Plays the stage's scenario with `runScenario`
  on its own server and ports (the P6 port allocator and server tracker). The first stage starts
  where its scenario starts; every later stage starts from the checkpoint the previous stage saved at
  its end (`checkpointAtEnd`; the last stage saves none). The stage budget (`timeoutGameMin`) replaces
  the scenario's timeout. A milestone scenario started from a checkpoint keeps its world rules but
  drops its fixtures (a free camp over the real one would be an assist); a skill scenario keeps its
  whole setup. A run passes the stage only when its status is `passed`; a run with Game Master assists
  is marked assisted and never counts as success. Server start-up failures are retried once on other
  ports; a scenario that failed on its own never is. Stage ids map to milestone scenarios in
  `STAGE_SCENARIOS`; a stage can name another scenario (`skill-smoke` chains two skill scenarios).
- **`assist` (`assist-player.ts`)** — the explicit Game Master assist, logged as `gm.assist`; every
  success rate is 0 %. It stays as the no-cost default.

Checkpoints are never deleted by the chain, so a stage can be replayed; remove `checkpoints/` by hand.

## Demo run

An assisted end-to-end run for a live demo: the dragon chain in one world, stage after stage, going
on past stages the team does not reach. It is a Game Master assist throughout (never a success).

```bash
npm run chain -- --player scenario --llm record --world pool-1 --demo --public-host 0.0.0.0 \
  --view-distance 10 --continue-on-fail \
  --stage-budgets m0=15,m1=20,m2=25,m3=20,m4=15,m5=25,m6=25,m7=30,m8=30 --port 25600 --rcon-port 25601
```

- `--world <id>` starts the first stage in that world template (every later stage continues in the
  world its checkpoint holds). `--demo`, `--public-host <ip>` and `--view-distance <n>` become the
  runner's `DemoSettings` and are passed to every stage. `--stage-budgets m0=15,...` sets the in-game
  minute budget per stage (it beats `--budget-game-min`).
- `--port` / `--rcon-port` are reused by every stage, so spectators reconnect to one address between
  stages (a stage ends, its server stops, the next one starts on the same ports).
- `--continue-on-fail` keeps going after a stage that is not reached. A checkpoint is saved at the end
  of every stage, passed or not, the last one included. The next stage starts from the previous
  checkpoint. If the previous stage was reached nothing else happens. If it was not reached the hand-over
  is a Game Master assist (`handover.ts`): before any agent acts, every team member is teleported to the
  next scenario's start place (right dimension) and gets its kit, and the stage is marked assisted
  and logged as `gm.assist` with the reason and what was given. A previous stage that left no checkpoint
  makes the next stage start from its own scenario start. For the End the vanilla obsidian platform is
  placed first. L3 chains refuse `--continue-on-fail`.
- `--from-checkpoint <name>` starts the first stage from a saved checkpoint instead of its scenario start,
  to redo a broken stage: `--from-checkpoint <m7 checkpoint> --stages m8`. The checkpoint name of every
  stage is printed when it is saved (`stage m7 (8/9): checkpoint saved: <name>`) and listed in
  `logs/chains/<chain id>/`.

Progress lines (stderr, prefix `[chain]`) per stage: `start, budget`, then the player's line (which
checkpoint, assisted or not), then `REACHED`/`NOT reached` and `checkpoint saved: <name>`.

## Limits today

- The default measurer reports no milestones (lane 5's `src/gm/measure/` is not wired into the
  runner), so a team stage of the dragon chain ends in `timeout`. The path is proven with the
  `skill-smoke` chain, whose scenarios pass through their own success predicates.
- Agent memories and plans are not part of a checkpoint yet (`noAgentState`; lane 4).

## Files

- `chain.ts` — schemas, the dragon, speedrun and `skill-smoke` chains, the stage-to-scenario map
- `runner.ts` — runs stages back to back, stops at the first failure (or goes on with `continueOnFail`), refuses assists in L3
- `scenario-player.ts` — the real stage player; `stage-scenario.ts` and `stage-outcome.ts` are its pure parts
- `chain-flags.ts` — the demo flags; `stage-start.ts` — where a stage starts from; `handover.ts` — the assisted hand-over commands
- `assist-player.ts` — the Game Master assist player
- `player-args.ts`, `chain-select.ts`, `real-player.ts` — flags and wiring of the entries
- `store.ts` — stored chain results; `report.ts` — per-milestone aggregation and the markdown table
- `run-chain.ts` — the nightly entry
