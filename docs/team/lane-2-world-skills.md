# Lane 2: World skills

Brief for the agent of lane 2. Start it with: "Read `docs/team/lane-2-world-skills.md` and work
through it." The team rules are in [README.md](README.md); they apply to every task below.

You build what the bodies do in the world: world templates, mining, travel, food, the Nether
portal and finding the stronghold.

## Read first

- [AGENTS.md](../../AGENTS.md) (especially the Mineflayer pitfalls), [CODE_GUIDELINES.md](../CODE_GUIDELINES.md)
- [04 Skills](../dragon/04-skills.md): the skill contract (§4.1) and your rows of the catalogue
- [09 Game mechanics](../dragon/09-game-mechanics.md) §9.3 (End portal, eyes) and §9.4 (Nether)
- [S0 report](../spikes/S0-report.md): eye tracking and portal travel were shown to work
- `src/contracts/skills.ts`, `src/body/` (`gathering.ts`, `movement.ts`)

## Tasks, in order

"Done when" for each task is in the [task graph](../dragon/05-task-graph.md#51-task-list).

| #   | Task    | What                                                      | Waits for           | Notes                                                                                                                                                        |
| --- | ------- | --------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **P4**  | World templates: seeds, pre-generation, recorded places   | —                   | `sim/worlds/*.json`; record fortress, bastion, stronghold, villages with `/locate` over RCON. Do this while S1 (lane 3) lands; it does not touch `src/body/` |
| 2   | **S3**  | Mining: tool choice, branch mining, lava and cave safety  | S1 (lane 3)         | `src/body/skills/mining/`: `mine_block`, `branch_mine`, `dig_down_safe`, `fill_bucket`                                                                       |
| 3   | **S5**  | Navigation: pathfinder fixes, long travel, return to POI  | S1                  | `src/body/skills/navigation/`, fork in `src/body/vendor/`: `explore`, `return_to`, `pillar_up`, `bridge`. Lane 3 needs `pillar_up` for the End               |
| 4   | **S9**  | Nether portal: obsidian or bucket casting, enter and exit | S3, S4 (lane 5), S5 | `src/body/skills/portal/`; remember linked portal coordinates                                                                                                |
| 5   | **S8**  | Food and wool: hunt, breed, shear, farm, cook             | S3, S4              | `src/body/skills/food/`; persona hook for the animal lover                                                                                                   |
| 6   | **S11** | Stronghold: eyes, triangulation, travel, dig, fill frames | S4, S5, S0 (done)   | `src/body/skills/stronghold/`; develop from the "eyes ready" checkpoint, use `/locate` only to check results                                                 |

## Files

You own `sim/worlds/`, `src/body/skills/{mining,navigation,food,portal,stronghold}/`,
`src/body/vendor/` and your scenarios in `sim/scenarios/<area>/`. Lane 3 owns the rest of
`src/body/` (executor, connection, registry): add your skill areas to the registry with one line
each, and ask lane 3 for anything else there.

## Things already learned

- Keep the pathfinder fixes: `setGoal(null)` instead of `stop()`, search radius 64 on `Movements`,
  `blocksCantBreak` for built blocks, chop logs only at or above foot level, cancel `collectBlock`
  tasks that fail.
- Thrown eyes break 20 % of the time and fly towards chunk corner (0, 0) of the stronghold's
  staircase chunk; two throws a few hundred blocks apart give the position. The nearest
  strongholds are 1,280–2,816 blocks from 0, 0, so S5 long travel matters for S11.
- Each End portal frame starts with an eye 10 % of the time; count before filling.
- Pathfinding in the Nether worked in the portal spike.
- Every skill follows `SkillSpec`: honours the `AbortSignal`, returns typed failures, has
  `preconditions` and an `estimate`. Leave a `hooks` field in the skill context for persona effects
  (lane 4 defines the general hook contract in week 1).
- Skills never decide what to do next (no gathering inside `craft`, no plans): agents decide.

## After each task

Open the PR to `main` with the task ID, the scenario and its success rate over at least 10 runs
once P5/P6 exist (before that, a check script and how many times it passed).
