# S0 spikes: report

Task **S0** from the [task graph](../dragon/05-task-graph.md): six short experiments that answer
whether a Mineflayer bot can do the risky parts of the dragon run before anyone builds skills on
them ([04-skills §4.4](../dragon/04-skills.md#44-risky-skills-spike-first)).

Run on 2026-12-06 against a local vanilla 1.21.4 server, using the test bot `Tester` and RCON to
set up each situation and read the result from the game state. The scripts are in
[`sim/spikes/`](../../sim/spikes); each prints one `RESULT` line. Run one with, for example:

```bash
npx tsx sim/spikes/dragon-damage.ts
```

## Summary

| Spike           | Answer                                                                                   | Decision                                      | Follow-up                                                             |
| --------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------- |
| Dragon damage   | **Yes.** A plain `bot.attack()` on the dragon deals damage                               | Go: melee works                               | S12: aim for the head; measure damage per hit in the real fight       |
| Crystal shot    | **Yes, with minecrafthawkeye**; a simple low-arc aim missed                              | Go: use hawkeye, budget ~8 s per shot         | S7: move hawkeye into `body`, fix or drop the low-arc aim             |
| Eye tracking    | **Yes.** The thrown eye is visible and flies exactly towards the stronghold              | Go: triangulation from two throws is feasible | S11                                                                   |
| Portal travel   | **Yes, both ways**, and pathfinding works in the Nether                                  | Go                                            | S9                                                                    |
| Bartering       | **Partly.** Piglins take the bot's gold, but no loot was collected in three tries        | Fallback stays open: enderman hunting         | S10: retry with a natural piglin in the Nether; compare with endermen |
| Beds in the End | **Likely yes.** Using a bed in the End consumed it, but no damage or crater was measured | Go with care                                  | S12: measure the blast at dragon range                                |

**Finding for every scenario:** the test world is set to **Peaceful** (`difficulty=peaceful` in
`server.properties`). On Peaceful, piglins do not pick anything up, hostile mobs such as blazes and
endermen do not stay, and explosions do not hurt players. Dragon scenarios must run on Normal; the
scenario runner (P5) should set the difficulty explicitly instead of relying on the world.

## Details

### Dragon damage (`dragon-damage.ts`)

- **Question.** The dragon is a multi-part entity: does `bot.attack()` on it deal damage?
- **Setup.** A dragon without AI was summoned 4 blocks from the bot in the Overworld. The bot held a netherite sword and made 6 hits, 0.7 s apart. Dragon health was read with `/data get`.
- **Result.** Health went 200 → 182, about 3 per hit, which fits the body-hit damage reduction. Two more rounds of 6 hits, aimed at the next entity ids (where the server keeps the parts), did nothing. The same result came back on a second run.
- **Meaning.** Melee works, but body hits are weak. Head hits, the perch timing and bed explosions matter for S12.

### Crystal shot (`crystal-shot.ts`)

- **Question.** Can a bot destroy an end crystal on a pillar with a bow?
- **Setup.** A crystal on a 6-block obsidian pillar at 20 and 35 blocks. Up to 4 shots each, comparing `minecrafthawkeye` with a low-arc aim computed from arrow physics (`flat-aim.ts`).
- **Result.**

  | Aim         | 20 blocks           | 35 blocks           |
  | ----------- | ------------------- | ------------------- |
  | hawkeye     | destroyed on shot 4 | destroyed on shot 2 |
  | low-arc aim | 4 misses            | 4 misses            |

  Hawkeye chose very high lobs (pitch ≈ 84°, apex near y = 138); an arrow was still in the air after 4 s, so each shot needs about 8 s.

- **Meaning.** Bow work is possible. The slow lobs are fine for crystals (static targets) but too slow against the dragon. The low-arc aim has a bug or convention mismatch to find in S7.
- **Note.** The minecrafthawkeye package is CommonJS with `exports.default`, so the plugin sits under `.default` when imported from ESM.

### Eye tracking (`eye-tracking.ts`)

- **Question.** Does a thrown eye of ender appear as an entity whose flight can be measured?
- **Setup.** Two eyes thrown with `activateItem()`, sampling every 100 ms for 2.5 s, compared with `/locate structure minecraft:stronghold`.
- **Result.** The `eye_of_ender` entity was seen in 24 samples per throw. Its flight bearing was −119.528°; the bearing to the stronghold was −119.527° (error 0.0004°). Both eyes were used up.
- **Meaning.** One throw gives an exact direction. Two throws from places a few hundred blocks apart give the position, which is the S11 plan. Expect to lose eyes.

### Portal travel (`portal-travel.ts`)

- **Question.** Can a bot enter a Nether portal, move in the Nether, and come back?
- **Setup.** An obsidian frame built and lit by command; the bot walks in, walks 5 blocks in the Nether, finds the Nether-side portal and walks back.
- **Result.** Into the Nether in 6.2–6.9 s, and pathfinding there worked. Back to the Overworld in 5.1–5.4 s. Two clean runs. One run on a dirty spot, where an old frame was still standing, failed and is not counted.
- **Meaning.** Dimension changes and pathfinding survive the trip. S9 can build on it, with portal coordinates kept in memory.

### Bartering (`bartering.ts`)

- **Question.** Do piglins take gold dropped by a bot and give loot the bot can collect?
- **Setup.** An Overworld piglin that cannot zombify, a golden helmet on the bot, and 4 gold ingots, each tossed and then collected.
- **Result.**
  - On Peaceful nothing happened (see the finding above).
  - On Normal, a summoned piglin picks gold up only with `CanPickUpLoot:1b`. Natural piglins have it; command-summoned ones apparently did not.
  - Even with that, no loot reached the bot in three runs. The bot also picked its own ingot back up when it stood too close, and once the piglin left its sight.
- **Meaning.** Not settled. S10 should try a natural piglin in a bastion and compare the time per pearl with enderman hunting before committing.

### Beds in the End (`end-bed.ts`)

- **Question.** Can a bot place and use a bed in the End to make it explode?
- **Setup.** The bot was teleported into the End on Normal difficulty, the dragon removed, and a bed placed 3 blocks away and used.
- **Result.** The bed was placed and, once used, was gone, as it is when a bed explodes outside the Overworld. The bot (Resistance III, about 4 blocks away) lost no health, and RCON found no crater under the bed.
- **Meaning.** The mechanism works from a bot. How strong the blast is, and whether it is worth the risk against the dragon, is for S12 to measure.

## How to rerun

1. Reset the world, enable RCON and start the server:

   ```bash
   ./scripts/reset-world.sh
   ```

   ```bash
   ./scripts/configure-server.sh
   ```

   ```bash
   ./scripts/start-server.sh
   ```

2. Run each spike with `npx tsx sim/spikes/<name>.ts`.

Several spikes build at fixed spots near (−620, −620), so reset the world between full rounds.
