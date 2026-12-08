# Lane 2 handoff: world skills

**For a new coding-agent context.** Start a session with:

> Read `AGENTS.md`, `docs/CODE_GUIDELINES.md`, `docs/team/README.md`,
> `docs/team/lane-2-world-skills.md`, `docs/STATUS.md` and this file, then continue lane 2.

Written on 2026-12-08 against `main` at `2058806`.

## What this lane is

Lane 2 owns what the bodies do in the world: world templates, mining, navigation, food and wool,
the Nether portal and the stronghold. You are the coding agent for Eugene's lane. Work only in the
lane's folders unless a change is explicitly a separate PR that its owner reviews.

**Owned folders:** `sim/worlds/`, `src/body/skills/{mining,navigation,food,portal,stronghold}/`,
`src/body/vendor/`, and lane-2 scenarios under `sim/scenarios/`.

**Not yours:** `src/body/` core (lane 3), `src/contracts/`, `src/config/`, `src/gm/` (lane 1),
`src/agents/` and `src/personas/` (lane 4), `src/knowledge/` and `src/planning/` (lane 5).
The skill registry is lane 3's; add one registration line per skill area.

## Current state on main

All lane-2 code is merged. Do **not** rewrite it from scratch and do **not** reuse the old local
branches from the previous session — they are behind main.

| Task                   | State                             | Evidence / remaining work                                                                                                                                                                            |
| ---------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P4** world templates | Done                              | PR #89; seed templates `sim/worlds/seed-42.json`, `seed-777.json`; builder `src/cli/worlds.ts`; check `sim/checks/world-template-check.ts`                                                           |
| **S3** mining          | Code merged; rates open           | `mine_block`/`branch_mine`/`dig_down_safe`/`fill_bucket` in `src/body/skills/mining/`; `mine-cobblestone-16` passed 5/5 in a controlled setup; `iron-from-surface-12` still below the 90 % done-when |
| **S5** navigation      | Code merged; rates and a bug open | `explore`/`return_to`/`pillar_up`/`bridge`; place tables merged (#145); **#160**: long `go_to` times out at 30 s, `trip-1000-and-back` names a place the body never saw                              |
| **S8** food and wool   | Code merged; rates and a bug open | `hunt`/`shear`/`breed`/`eat`/`farm_crops`; #151 made hunt wait for animals; **#161**: shear and team-food find no animals                                                                            |
| **S9** portal          | Obsidian route done               | PR #142: 10-obsidian build, enter/exit; **#143 S9b**: `cast_portal_bucket` (water + lava) is still open                                                                                              |
| **S11** stronghold     | Stronghold-room part done         | PR #150; portal room **9/9**, but the trip from camp is **0/3** (deaths in the portal room after the 1,600-block trip)                                                                               |

Tracking issues that stay open until their "done when" rate is met: **#28 S3**, **#30 S5**,
**#35 S8**. Follow-up issues: **#160** (S5), **#161** (S8), **#143** (S9b).

`docs/STATUS.md` is the authoritative snapshot; read it before planning. It also lists the latest
live team results and which other lanes are still moving.

## Work in this order

1. **#160 — S5 long travel.** Reproduce `npm run sim -- run trip-1000-and-back`. Read the current
   navigation code and the body place table (`src/body/places/`) before changing anything. The
   30-second `go_to` timeout and the place name resolution are the likely causes. Test the
   1,000-block trip and back, then run it ≥ 10 times.
2. **#161 — S8 animals.** Reproduce `shear-wool-4-beds` and `team-fed-2-days`. Check that the
   scenario fixture animals exist and are visible to the body; `sim/checks/food-check.ts` is useful
   for a private live check. Then run the two scenarios ≥ 10 times.
3. **#143 — S9b bucket casting.** Implement `cast_portal_bucket` with the existing `fill_bucket`
   building blocks and the scene from `portal-cast-bucket` (lava pool, empty buckets, water bucket).
   Keep `build_portal_obsidian` intact and never require diamond tools for casting.
4. **Measure the done-when rates** for S3, S5 and S8 from the relevant checkpoints with
   `npm run sim -- batch ... --seeds 10`, then `npm run sim -- report runs/batch-<time> --by variant`.
   Report rates with the 95 % Wilson interval; under 10 runs is "too few".
5. **S11 trip from camp.** Portal room 9/9 is good; the 1,600-block trip kills the bot in the portal
   room (0/3). Investigate stronghold approach, shaft safety and room entry; do not weaken the
   measurement.
6. Only then close #28/#30/#35 with the measured rates.

## Non-negotiable experiment rules

- Agents are told only "Defeat the Ender Dragon". Never put a strategy, phase list, item count or
  order of work into a prompt, config, scenario or variant.
- Code gives facts and checks form, never content. The Game Master never edits plans.
- M0–M8 are measurement only; agents never see them.
- Only the Game Master knows traits and motives. Workers never share memory; information moves only
  through proximity speech.
- Personas are visible through code hooks; a refusal is `REFUSED`. Never expose persona data to
  agents.
- Reported progress and measured progress stay separate.

## Workflow

- Branch from the latest `main`: `<task-id>-<short-name>` (for example `s9b-bucket-cast`). One
  issue, one branch, one PR. Never stack branches on other unmerged work.
- Pull `main` daily; rebase before opening the PR.
- Tests first. Unit tests live next to the code (`*.test.ts`). Skills also need their scenario.
- `npm run check` must pass. A PR says `Closes #<issue>`, what was tested, the run count and the
  success rate with the interval. Do not merge your own PR.
- Contract changes always go in a separate small PR approved by every lane that uses the file.
- Add every new game fact to `docs/dragon/09-game-mechanics.md` and every Mineflayer pitfall to
  `AGENTS.md` in a separate `docs:` PR.

## Environment on this machine (Windows)

- Use `npm.cmd`; PowerShell blocks `npm.ps1` by execution policy.
- Git Bash is at `C:\Program Files\Git\bin\bash.exe`. `core.autocrlf` must stay `false`.
- `gh` is at `C:\Program Files\GitHub CLI\gh.exe` but is not in PATH by default. It is authenticated
  as `just-exp-agent`, which has **read-only** access to `Mrjoulin/minecraft-agents`. `origin_1`
  (`just-exp-agent/minecraft-agents`) is the write fork; push branches there and open PRs to
  upstream.
- The pre-push hook runs `npm test`; Windows has platform-only failures (symlinks, `/` vs `\`,
  `mkfifo`, one batch test). Use `--no-verify` for fork pushes only when the failures are those, and
  rely on GitHub Actions (Linux) for the real check.
- `.env` exists. It currently uses `LLM_API_KEY`, while `src/config/` reads
  `OPENCODE_API_KEY`; live LLM calls will fail until the name is fixed. Never print the key.
  `RCON_PASSWORD` is present.
- `server/server.properties` has RCON enabled on 25575. `./scripts/start-server.sh` fails on Windows
  (`mkfifo: Operation not supported`); start the server from `server/` with
  `java -Xmx3G -jar server.jar nogui`. Only one server per world folder.
- `world-backup/` is **missing**; `scripts/reset-world.sh` cannot restore. The team's local world
  (seed `-4172144997902289642`) is not on this machine, so `sim/worlds/local.json` scenario runs
  fail until it is restored. P4 seed templates are in `worlds/seed-42` and `worlds/seed-777`
  (ignored by git) if they still exist locally; do not substitute them for the team's local
  manifest without saying so.
- Never commit `server/`, `world-backup*/`, `worlds/`, `runs/`, `logs/`, `recordings/` or `.env`.

## Handy commands

```bash
git pull --ff-only
npm.cmd install
npx.cmd vitest run src/body/skills/navigation
npm.cmd run typecheck
npm.cmd run lint && npm.cmd run lint:deps && npm.cmd run knip
npx.cmd tsx sim/checks/mining-check.ts        # needs the live server
npm run sim -- run trip-1000-and-back
npm run sim -- batch iron-from-surface-12 --seeds 10 --parallel 2
npm run sim -- report runs/batch-<time> --by variant
```

## What the previous context got wrong (avoid repeating)

- Do not copy branches from the old session or treat their commit hashes as current: S3/S5/S8/S9/S11
  were integrated on main by later PRs and the old branches are behind.
- Do not hard-code test-world coordinates into skills. Use the body's place table / manifest.
- Do not use `/locate` inside a skill that agents use; `/locate` is ground truth for checks and
  checkpoints only.
- A live check on a dirty local world is not a scenario result. Report the runner's `PASSED` rate.
- A global time-based wait is not a success signal; verify the game state (inventory, dimension,
  RCON facts).
