# 4. Skills and tools

Skills are the agents' hands: deterministic code that turns "mine 12 iron ore" into packets. The
LLM never moves the bot directly; it only picks skills and their arguments. Good skills matter
more than good prompts: in the prototype almost every visible failure was a skill failure
(pathfinding latch, door placement, crafting timeouts), not a reasoning failure.

## 4.1 Skill contract

Every skill follows the same TypeScript interface (in `src/contracts/`), so the executor, the
LLM tool list, the scenario tests and the fast simulator (SimBody) all use one definition.

```ts
interface Skill<Args, Out> {
  name: string // "mine_ore"
  description: string // one line, shown to the LLM
  args: ZodSchema<Args> // validated before running
  preconditions(ctx, args): Missing[] // e.g. [{need: "stone_pickaxe"}]
  run(ctx, args, signal: AbortSignal): Promise<SkillResult<Out>>
  estimate?(ctx, args): { seconds: number } // used by the planner and by SimBody
}

type SkillResult<Out> =
  { ok: true; out: Out; took: number } | { ok: false; code: FailureCode; detail: string; took: number }

type FailureCode =
  | 'NO_PATH'
  | 'NO_TOOL'
  | 'NO_MATERIAL'
  | 'TARGET_GONE'
  | 'INVENTORY_FULL'
  | 'DANGER'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'REFUSED'
  | 'INTERNAL'
```

Rules for every skill:

- Cancellable through the `AbortSignal`, and it cleans up after itself (stops the pathfinder with
  `setGoal(null)`, cancels collect tasks, releases held keys). Both bugs we hit in the prototype
  came from missing cleanup.
- Bounded: a timeout derived from `estimate`, never an open-ended wait.
- Emits `skill.start`, `skill.progress`, `skill.end` events with the arguments and result.
- `REFUSED` is the only code persona hooks may return, so refusals are visible in the log and to
  the commander.
- Has at least one scenario test (see [06-simulation-and-testing.md](06-simulation-and-testing.md))
  and its success rate is tracked over time.

## 4.2 Catalogue

The phase column says where a skill is first needed in a typical game (milestones in
[01-goal-and-game-plan.md](01-goal-and-game-plan.md)); it is not an order the agents have to follow.
"Have" means the prototype already has a working version that needs to be moved onto the new
contract.

### Movement and world

| Skill                               | First needed | Notes                                                                                                                                                                                                                                                     |
| ----------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `go_to(pos, range)`                 | all          | Have. Hardened pathfinder, stuck detection, chunk-unload handling                                                                                                                                                                                         |
| `explore(direction, radius, until)` | M1+          | Spiral/line search until a predicate (block, entity, biome)                                                                                                                                                                                               |
| `return_to(poi)`                    | all          | Uses memory; survives dimension changes                                                                                                                                                                                                                   |
| `mark_place(name)`                  | all          | Names the spot the body stands on; `return_to` then takes the name. Each body also knows `spawn` and the chests, tables, furnaces and portals it saw (`chest-1`, `furnace-2`), listed to the worker as facts; places heard in speech are not added (#138) |
| `pillar_up(n)`, `bridge(dir, n)`    | M2+, M8      | Needed for End pillars and Nether gaps                                                                                                                                                                                                                    |
| `dig_down_safe(y)`                  | M2+          | Staircase down, checks for lava and caves below                                                                                                                                                                                                           |
| `place_block`, `place_torch`        | all          | Have (placement), torches for the nyctophobe and caves                                                                                                                                                                                                    |
| `use_door`, `use_portal`            | M4+          | Enter/leave Nether, record linked portal coordinates                                                                                                                                                                                                      |

### Resources

| Skill                               | First needed | Notes                                                          |
| ----------------------------------- | ------------ | -------------------------------------------------------------- |
| `collect_logs(n)`                   | M1           | Have                                                           |
| `mine_block(type, n)`               | M1+          | Tool selection via `mineflayer-tool`; picks up drops           |
| `branch_mine(ore, y, n)`            | M2–M3        | Iron near y 16, diamonds near y −58; lava checks on every step |
| `hunt(animal, n)` / `breed(animal)` | M1–M2        | Food and wool; persona hook for the animal lover               |
| `shear(sheep)`                      | M2           | Wool without killing, an option the animal lover accepts       |
| `farm_crops()`                      | M1+          | Plant, wait, harvest wheat; bread                              |
| `fill_bucket(water/lava)`           | M2+          | Needed for portal casting and safety                           |

### Crafting and items

| Skill                               | First needed | Notes                                                                                                                |
| ----------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------- |
| `craft(item, n)`                    | all          | Crafts missing intermediates from recipe data (K1), places a table if needed; never gathers raw materials on its own |
| `smelt(item, n, fuel)`              | M2+          | Furnace management; can leave and come back                                                                          |
| `deposit`, `withdraw`, `read_chest` | all          | Have                                                                                                                 |
| `give(player, item, n)`             | all          | Have                                                                                                                 |
| `equip_best()`                      | all          | `mineflayer-armor-manager` + our tool choice                                                                         |
| `eat()`                             | all          | `mineflayer-auto-eat` in the needs chain                                                                             |

### Combat

| Skill                | First needed | Notes                                                               |
| -------------------- | ------------ | ------------------------------------------------------------------- |
| `fight(entity)`      | M1+          | Melee with sword timing and shield; based on `mineflayer-pvp`       |
| `shoot(entity\|pos)` | M5, M8       | Bow with ballistic aiming (`minecrafthawkeye`)                      |
| `retreat(from)`      | all          | Danger chain; uses blocks and water                                 |
| `kill_blaze()`       | M5           | Fight from cover; shield against fireballs                          |
| `kill_enderman()`    | M6           | Fight under a 2-block-high roof; never look at endermen by accident |

**Body reflexes.** A body created with `reflexes: true` (every member of a team run, the commander
included) runs the S2 survival reflexes on the danger and needs chains and routes the agent's skill
calls through the mission chain, so danger pre-empts them. Danger covers lava, deep drops and hostile
mobs: within 5 blocks, or within 24 blocks for 4 s after the body was hurt (a skeleton shooting from
range). The body hits back: `fight` with the best sword, or the `brawl` skill with an axe or bare hands
when it has no sword, because a zombie is as fast as the bot and running from it only gives it free
hits. It runs only from creepers and other mobs a blow does not answer, or at 8 health or less, and
eats at 6 or less. A reaction that fails is not repeated for 2.5 s (the other one is tried instead:
flee fails, so fight; fight fails, so flee), and two flights within 8 s that did not shake the mob off
turn into a fight. While a reflex runs, background movement calls (`holdNear`, `followPlayer`,
`stopMoving`) do nothing, so a commander's watch loop cannot cancel a flight. Skills that defend
themselves (`fight`, `shoot`, `kill_*`, `survive_night`, ...) keep the body while they run, and the
reflexes stay off in the End. This is body mechanics, not strategy: no agent is told about it.

### Nether, stronghold, End

| Skill                     | First needed | Notes                                                                                                                                                         |
| ------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `build_portal_obsidian()` | M4           | Needs 10 obsidian (diamond pickaxe)                                                                                                                           |
| `cast_portal_bucket()`    | M4           | Water + lava casting, as AltoClef and unionclef do; no diamonds needed                                                                                        |
| `find_fortress()`         | M5           | Explore along the z axis in the Nether; recognise nether brick                                                                                                |
| `barter(gold)`            | M6           | Wear one gold armour piece; drop ingots near piglins; collect returns                                                                                         |
| `throw_eye()`             | M7           | `activateItem`, track the `eye_of_ender` entity, record its direction, pick the eye up; a diving eye marks the spot                                           |
| `triangulate()`           | M7           | Two throws from points ~200+ blocks apart → intersection (least squares for more); the skill does not move the bot, `return_to` does                          |
| `open_end_portal()`       | M7           | Walk to the staircase (+4, +4 from the estimate), dig a shaft to stronghold stone, find the portal room, fill the frames; also works from inside a stronghold |
| `destroy_crystal(c)`      | M8           | Shoot open crystals; pillar up and break the two caged ones                                                                                                   |
| `fight_dragon()`          | M8           | Detect perching, melee the head or use bed explosions; avoid dragon breath                                                                                    |

## 4.3 Libraries and how we use them

| Library                          | Use                                    | Maintenance (Dec 2026)                         | Decision                                                                                             |
| -------------------------------- | -------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `mineflayer` 4.39                | Protocol, physics, inventory, entities | Active                                         | Core dependency                                                                                      |
| `mineflayer-pathfinder` 2.4.5    | A* movement                            | npm release from 2023; repository still active | Vendor into `src/body/vendor/` and fix bugs there (latching `stop()`, search limits, Nether hazards) |
| `mineflayer-collectblock` 1.6    | Mine + pick up                         | Old                                            | Keep for simple cases; our `mine_block` wraps it                                                     |
| `mineflayer-pvp` 1.3.2           | Melee                                  | 2022                                           | Use as a starting point; fork once we need shield and critical-hit timing                            |
| `mineflayer-armor-manager` 2.0.1 | Equip armour                           | 2023                                           | Use as is                                                                                            |
| `mineflayer-auto-eat` 5.0.3      | Eating                                 | 2025                                           | Use as is, driven by the needs chain                                                                 |
| `mineflayer-tool` 1.2.0          | Best-tool selection                    | 2022                                           | Use as is                                                                                            |
| `minecrafthawkeye` 1.3.9         | Bow ballistics                         | 2024                                           | Spike first (end crystals are static targets, which is the easy case)                                |
| `minecraft-data` 3.119           | Recipes, blocks, items, drops          | Active                                         | Source for the fact lookup tools                                                                     |
| `prismarine-viewer`              | 3D spectator view                      | 2025                                           | Keep for the dashboard                                                                               |

`miner-org/mineflayer-baritone` (a newer pathfinder) is worth a look if the vendored pathfinder
cannot be made reliable, but it has a small community, so it is a fallback and not the plan.

Reference implementations we study but do not copy (both GPL-3.0): AltoClef's
`tasks/speedrun/` (`BeatMinecraft2Task`, `KillEnderDragonTask`, `KillEnderDragonWithBedsTask`,
`CollectBlazeRodsTask`, `LocateStrongholdCoordinatesTask`) and unionclef's bucket portal casting.
Mindcraft's `skills.js` (MIT) can be copied with attribution.

## 4.4 Risky skills: spike first

Some skills depend on Mineflayer details nobody on the team has tried. Each gets a one-to-two-day
spike in sprint 1 (task S0 in the [task graph](05-task-graph.md)), run in a scenario that starts
right at the problem:

| Spike           | Question                                                              | If it fails                                                                |
| --------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Dragon damage   | Does `bot.attack()` on the dragon (a multi-part entity) deal damage?  | Bed explosions, arrows only, or attack packets aimed at part ids           |
| Crystal shot    | Can a bot hit an end crystal from the ground with `minecrafthawkeye`? | Pillar up to every crystal and break it by hand                            |
| Eye tracking    | Does the thrown `eye_of_ender` entity appear with usable positions?   | Use `/locate` only in L1 scenarios; triangulate from F3-style heading math |
| Portal travel   | Do bots survive dimension changes and keep their pathfinder state?    | Reconnect handling in `use_portal`                                         |
| Bartering       | Do piglins pick up dropped gold and give items back to the bot?       | Enderman hunting as the only pearl source                                  |
| Beds in the End | Can a bot place and use a bed in the End to cause the explosion?      | Melee and arrows only                                                      |

**Results (2026-12-06):** see the [S0 report](../spikes/S0-report.md). Dragon damage, crystal shots
(with minecrafthawkeye), eye tracking, portal travel, bartering and bed explosions work; beds must
go off next to the dragon's head to matter. The test world must run on Normal difficulty, not
Peaceful. The game mechanics behind these skills, with numbers and sources, are in
[09 Game mechanics](09-game-mechanics.md).
