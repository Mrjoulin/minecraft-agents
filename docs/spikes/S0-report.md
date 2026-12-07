# S0 spikes: report

Task **S0** from the [task graph](../dragon/05-task-graph.md): short experiments that answer
whether a Mineflayer bot can do the risky parts of the dragon run before anyone builds skills on
them ([04-skills §4.4](../dragon/04-skills.md#44-risky-skills-spike-first)).

Run on 2026-12-06 against a local vanilla 1.21.4 server, using the test bot `Tester` and RCON to
set up each situation and read the result from the game state. The scripts are in
[`sim/spikes/`](../../sim/spikes); each prints one `RESULT` line. Run one with, for example:

```bash
npx tsx sim/spikes/dragon-damage.ts
```

## Summary

| Spike           | Answer                                                                                          | Decision                                             | Follow-up                                                         |
| --------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------- |
| Dragon damage   | **Yes.** A plain `bot.attack()` on the dragon deals damage                                      | Go: melee works                                      | S12: aim for the head; measure damage per hit in the real fight   |
| Crystal shot    | **Yes, with minecrafthawkeye**; a simple low-arc aim missed                                     | Go: use hawkeye, budget ~8 s per shot                | S7: move hawkeye into `body`, fix or drop the low-arc aim         |
| Eye tracking    | **Yes.** The thrown eye is visible and flies exactly towards the stronghold                     | Go: triangulation from two throws is feasible        | S11                                                               |
| Portal travel   | **Yes, both ways**, and pathfinding works in the Nether                                         | Go                                                   | S9                                                                |
| Bartering       | **Yes.** 4 of 4 ingots bartered, by tossing or by using the ingot on the piglin; loot collected | Go: prefer "use", ~15 gold per pearl                 | S10: compare time per pearl with enderman hunting                 |
| Beds in the End | **Yes.** The blast hurts the user: 33 damage at 3 blocks, 65–80 % of the wiki formula           | Go with care: the user must keep ~5+ blocks or cover | S12: test on a live, landing dragon so the blast reaches the head |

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

- **Question.** Do piglins take gold from a bot and give loot the bot can collect?
- **Setup.** An Overworld piglin that cannot zombify, a golden helmet on the bot, and 4 gold ingots: 2 tossed next to the piglin, 2 used on it (right-click with the ingot in hand, which the [wiki](https://minecraft.wiki/w/Bartering) lists as the other way to barter in Java). After each, the spike counts non-gold items near the piglin over RCON and walks over them.
- **First runs (inconclusive).**
  - On Peaceful nothing happened (see the finding above).
  - On Normal, a summoned piglin picks gold up only with `CanPickUpLoot:1b`. Natural piglins have it; command-summoned ones apparently did not.
  - No loot reached the bot in three runs. The bot picked its own ingot back up when it stood too close, and once the piglin left its sight.
- **Rerun (2026-12-06, with the bot stepping back and loot counted on the ground).** All 4 ingots were bartered, 2 by tossing and 2 by use; each left one loot stack on the ground, and the bot collected soul sand, leather, a potion, blackstone, seeds and dirt. The bot lost no health.
- **Meaning.** Bartering works for a bot. "Use the ingot on the piglin" avoids the pickup race. With pearls at 10/459 in 1.21.4 (2–4 each), expect ~15 gold per pearl ([mechanics §9.4](../dragon/09-game-mechanics.md#94-the-nether)).

### Beds in the End (`end-bed.ts`)

- **Question.** Can a bot place and use a bed in the End to make it explode?
- **Setup.** The bot was teleported into the End on Normal difficulty, the dragon removed, and a bed placed 3 blocks away and used.
- **Result.** The bed was placed and, once used, was gone, as it is when a bed explodes outside the Overworld. The bot (Resistance III, about 4 blocks away) lost no health, and RCON found no crater under the bed.
- **Meaning.** The mechanism works from a bot. Why the bot lost no health here is not known (it was in survival mode); the follow-up below measured the blast properly.

### Bed damage (`bed-damage.ts`)

- **Question.** How much does a bed explosion hurt a player, and the dragon, compared with the [wiki formula](../dragon/09-game-mechanics.md#explosion-damage-beds-crystals)?
- **Setup.** In the End on Normal, survival mode, Health Boost X (60 health), fire resistance, no armour. Each trial on fresh ground 60 blocks from the centre. Beds placed by `/setblock` and used by the bot; for the dragon trials the bot's block reach was raised to 16 so it could stand 12 blocks away. The dragon was summoned with `NoAI`, facing towards or away from the bed. Health read over RCON.
- **Result.**

  | Target              | Distance | Measured | Formula, full exposure | Formula, body reduction |
  | ------------------- | -------: | -------: | ---------------------: | ----------------------: |
  | Bot                 |     3.04 |     32.9 |                   42.3 |                         |
  | Bot                 |     5.02 |     20.1 |                   27.1 |                         |
  | Bot                 |     7.02 |      9.3 |                   14.6 |                         |
  | Dragon, head facing |        2 |     12.6 |                   51.4 |                    13.9 |
  | Dragon, tail facing |        2 |      6.0 |                   51.4 |                    13.9 |
  | Dragon, either way  |        4 |        0 |                   34.6 |                     9.7 |
  | Dragon, tail facing |        6 |      1.5 |                   20.6 |                     6.2 |

- **Meaning.**
  - The bot took 65–80 % of the open-air value; uneven End stone blocks some of the rays. A bot with 20 health dies to a bed within ~4 blocks.
  - A NoAI dragon took at most body-reduced damage, and only when a part was close. Its parts are spread over a ~16-block body, and its position is not where the head is. Damage counts per part distance, so the bed has to go off next to the **head**, as speedrunners do when the dragon swoops in to perch ([mechanics §9.2](../dragon/09-game-mechanics.md#how-speedrunners-kill-the-dragon-one-cycle)). That needs a live dragon; S12 measures it.

### Bed damage on Paper

- **Question.** Spigot-based servers once ignored bed explosions on a landing dragon (SPIGOT-6252). Does
  Paper 1.21.4 behave like vanilla?
- **Setup.** The same `bed-damage.ts`, run on 2026-12-07 against Paper 1.21.4 build 232 with the runner's
  Paper settings (`sim/runner/paper-config.ts`), started from the Paper template, then again on vanilla
  from the vanilla template. The spike now places each bed at the bot's position as the server reports
  it and waits until the bot sees the bed: on Paper the bot's own position lagged the server's after a
  teleport, and the first two Paper attempts stopped with "bed not found".
- **Result.**

  | Target              | Distance | Vanilla | Paper |
  | ------------------- | -------: | ------: | ----: |
  | Bot                 |     3.04 |    32.9 |  34.4 |
  | Bot                 |       ~5 |    20.1 |  14.0 |
  | Bot                 |     7.02 |     9.3 |   9.3 |
  | Dragon, head facing |        2 |    12.6 |     0 |
  | Dragon, tail facing |        2 |     6.0 |     0 |
  | Dragon, 4 and 6     |   4 or 6 |   0–0.5 |     0 |

  (The Paper bot at "5" stood 4.72 blocks away, vanilla 5.02; terrain differs per spot.)

- **Decision.** Paper hurts players like vanilla but the dragon not at all, so it cannot test bed
  tactics. The End fight runs on vanilla; the scenario runner refuses `phase:m8` scenarios on Paper.
  Paper stays available for the other phases.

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

Several spikes build at fixed spots near (−620, −620), and `bed-damage.ts` leaves craters in the End, so reset the world between full rounds.
