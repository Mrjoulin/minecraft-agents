# 09 Game mechanics for the dragon run

Facts about Minecraft **Java 1.21.4** that the skills, scenarios and checks depend on, with where
each one comes from. Collected on 2026-12-06 from the [Minecraft Wiki](https://minecraft.wiki/),
speedrun guides and our own experiments ([S0 report](../spikes/S0-report.md)).

> **Not for prompts.** This page is for us: to write skills, set up scenarios, judge plans and
> explain results. Rule 1 in [AGENTS.md](../../AGENTS.md) still holds. No fact, number or tactic
> from here goes into an agent prompt, config or scenario as an instruction. Agents may look facts
> up through K-lane tools, the way a player reads a wiki, but they choose the strategy.

## 9.1 How to look things up

| Source                                                                          | Use it for                                                    | Notes                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Minecraft Wiki MCP server (`minecraft-wiki` in [`.mcp.json`](../../.mcp.json))  | Finding a page, reading the text of one section               | Tools: `minecraft_wiki_search`, `_get_page` (lead and section list), `_get_section`, `_get_categories`, `_get_category_members`, `_resolve_redirect`. **Numbers inside wiki templates come back empty** ("restores HP every …"); never take a number from it without checking the raw page |
| [`scripts/wiki.sh`](../../scripts/wiki.sh) `"Page title"`                       | Exact numbers: health, damage, chances, ranges                | Prints the raw wikitext (`{{hp\|50}}`, `{{frac\|10\|459}}`), follows one redirect; pipe into `grep`                                                                                                                                                                                        |
| [minecraft.fandom.com](https://minecraft.fandom.com/wiki/Minecraft_Wiki)        | Second opinion, older tutorials                               | Unofficial and no longer updated. It shows a bot check to scripts and to the built-in browser, so open it by hand                                                                                                                                                                          |
| Speedrun guides ([speedrun.com](https://www.speedrun.com/mc), community guides) | Which tactics are proven fast, how the dragon fight is played | Treat as practice, not as rules; check the mechanic on the wiki and in a spike                                                                                                                                                                                                             |
| A spike against our server (`sim/spikes/`)                                      | Anything we build a skill on                                  | The only source that proves a _bot_ can do it                                                                                                                                                                                                                                              |

**Check the version.** The wiki describes the newest release (26.x at the time of writing), not
1.21.4. Look at the page's history table (`{{HistoryLine|...}}` rows) for changes after 1.21.4.
Example: bartering weights are out of 469 since 1.21.6 (dried ghast added); in 1.21.4 they are out
of 459.

## 9.2 The dragon fight

| Fact                                          | Value                                                                                               | Source                                               |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Dragon health                                 | 200                                                                                                 | wiki, Ender Dragon                                   |
| Damage to any part except the head            | `damage / 4 + min(1, damage)`; a head hit removes the reduction for that moment                     | wiki; our melee spike: netherite sword 8 → 3 per hit |
| What can hurt it                              | Players and explosions only; immune to fire, fall, status effects (except Harming)                  | wiki                                                 |
| Arrows while perched                          | **No damage** (they bounce off); in flight they hit                                                 | wiki                                                 |
| End crystals                                  | 10, on top of the obsidian pillars (ring of radius ~42 around 0,0); **2 caged** by iron bars        | wiki, End Crystal                                    |
| Crystal healing                               | 1 HP every 10 ticks (0.5 s) from the nearest crystal within 32 blocks                               | wiki                                                 |
| Breaking the crystal that is healing it       | 10 damage to the dragon                                                                             | wiki                                                 |
| End crystal explosion                         | Power 6 (bed: 5, TNT: 4)                                                                            | wiki, Explosion                                      |
| Wing / head hit on a player                   | 5 / 10 (Normal); head 15 on Hard; throws the player up                                              | wiki                                                 |
| Perch chance at the end of each circling path | `1 / (3 + crystals alive)`: 1 in 13 with all crystals, 1 in 3 with none                             | wiki                                                 |
| Perch spot                                    | Top of the exit portal at (0, 0); in 1.21.4 it circles down slowly before landing (MC-271336)       | wiki                                                 |
| Breath attack                                 | Only when a player is within 20 blocks of the portal; ~3 s, lingering harming cloud                 | wiki                                                 |
| Leaves the perch                              | After 4 breath attacks, no player within 150 blocks, or **more than 50 damage taken while perched** | wiki                                                 |
| Dragon fireballs                              | One per crystal the player breaks, plus some at random; leave a harming cloud                       | wiki                                                 |

### Explosion damage (beds, crystals)

From the wiki's Explosion page (Java):

```
impact = (1 - distance / (2 × power)) × exposure      exposure = share of rays not blocked (0–1)
damage = 7 × power × (impact² + impact) + 1           range = 2 × power (10 blocks for a bed)
```

Players take this on Normal, half plus one on Easy (capped at the full value), 1.5× on Hard, and
nothing on Peaceful. Resistance and Blast Protection reduce it further.

| Distance from a bed explosion          |   1 |   2 |   3 |   4 |   5 |   6 |   8 |  10 |
| -------------------------------------- | --: | --: | --: | --: | --: | --: | --: | --: |
| Formula, full exposure                 |  61 |  51 |  43 |  35 |  27 |  21 |   9 |   0 |
| Our bot, open End ground               |     |     |  33 |     |  20 |     |     |     |
| Same with only body reduction (dragon) |  16 |  14 |  12 |  10 |   8 |   6 |   3 |   0 |

The measured damage to the bot was 65–80 % of the open-air value: on uneven End stone some rays
are blocked ([S0 report](../spikes/S0-report.md#bed-damage-bed-damagets)). A bot with 20 health
dies to a bed within about 4 blocks on Normal.

### How speedrunners kill the dragon ("one-cycle")

Speedrunners kill the dragon on its first perch with **beds**: stand at the exit portal, put a
block on the top of the portal pillar, wait until the dragon swoops down to land, place a bed there
and use it so the explosion catches the **head**. A head hit at about 2 blocks is ~51 damage, so
4–7 beds kill it. The explosion makes the dragon abort the landing and try again, which gives time
for the next bed. Players shield themselves behind the portal's bedrock or stand inside the portal
basin. Fallbacks are the crystals-first route (bow or snowballs on the open pillars, climbing to
the caged ones), then melee on the head while it perches.

This explains why our NoAI-dragon test got only body damage: the blast has to reach the head, and
the head of a dragon summoned for a test is not where the bed was.

On Spigot (and forks such as Paper) the dragon ignored bed explosions while landing until a
CraftBukkit fix in January 2022 ([SPIGOT-6252](https://hub.spigotmc.org/jira/browse/SPIGOT-6252)).
On Paper 1.21.4 (build 232) beds still do not hurt the dragon at all, even a NoAI dragon 2 blocks
away, while vanilla takes 6–13 damage there and players take the same damage on both
([S0 report](../spikes/S0-report.md#bed-damage-on-paper)). End fight scenarios therefore run on vanilla.

## 9.3 Finding and opening the End portal

| Fact                   | Value                                                                                                                  | Source                     |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Eye of ender throw     | Flies ~12 blocks towards the nearest stronghold, rising; dives down when within 12 blocks of the target                | wiki, Eye of Ender         |
| Breaks                 | 20 % per throw (80 % drops and can be picked up)                                                                       | wiki                       |
| What it points at      | The north-west corner (chunk 0, 0) of the chunk with the stronghold's starting staircase; the stairs are at 4, 4 in it | wiki, Defeating the dragon |
| Precision              | Our spike: flight bearing within 0.0004° of the true bearing                                                           | S0 eye-tracking            |
| Strongholds near spawn | First ring: 3 strongholds, 1,280–2,816 blocks from (0, 0), roughly 120° apart                                          | wiki, Stronghold           |
| Our test world         | Nearest stronghold at (−1264, ~, −1856), ~2,245 blocks from 0, 0                                                       | S0, `/locate`              |
| Portal room            | At most ~5 corridors from the entrance; silverfish spawner on the stairs to the portal                                 | wiki tutorial              |
| Portal frame           | 12 frames; each already holds an eye with 10 % chance, so ~1.2 on average                                              | wiki, End Portal           |
| Eye recipe             | 1 ender pearl + 1 blaze powder; 1 blaze rod → 2 powder                                                                 | wiki; K1 `recipe()`        |
| Arriving in the End    | On a 5×5 obsidian platform ~100 blocks east of the exit portal; no way back until the dragon dies                      | wiki, The End              |

Speedrunners find the stronghold by two throws a few hundred blocks apart and intersecting the two
lines, or with a Bayesian calculator (Ninjabrain Bot) that also uses the ring distances. Both fit
S11: our bot can read the eye's flight exactly.

## 9.4 The Nether

| Fact                      | Value                                                                                                                                              | Source                |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| Nether portal frame       | 4×5 minimum (10 obsidian without corners), lit with flint and steel or a fire charge                                                               | wiki, Nether Portal   |
| Travel                    | Stand in the portal 4 s (survival); our bot needed 5–7 s including loading                                                                         | wiki; S0 portal       |
| Coordinates               | Nether X and Z = Overworld / 8                                                                                                                     | wiki                  |
| Obsidian without diamonds | Water flowing over a lava source makes obsidian (bucket casting); mining it needs a diamond pickaxe                                                | wiki, Obsidian        |
| Ruined portals            | Common in both dimensions; a damaged frame (15 % crying obsidian, which does not work in a frame), a chest, often lava nearby                      | wiki, Ruined Portal   |
| Fortress or bastion       | The Nether is split into 432×432 regions; each gets a fortress (40 %) or a bastion (60 %; not in basalt deltas)                                    | wiki, Nether Fortress |
| Blazes                    | Only in fortresses, up to 2 spawners each; 20 health; drop 0–1 rod (killed by a player); fireballs 5 damage on Normal                              | wiki, Blaze           |
| Endermen                  | Drop 0–1 pearl; common in warped forests (groups of 4), also nether wastes, soul sand valley; angered by eye contact; a carved pumpkin prevents it | wiki, Enderman        |
| Ender pearl               | Stacks to 16; thrown pearl teleports with 5 damage; 1 s cooldown                                                                                   | wiki, Ender Pearl     |

### Bartering

- Only **adult** piglins barter; babies (20 % of spawns) take gold and give nothing. Piglins attack
  players without at least one piece of golden armour.
- A piglin takes a gold ingot from the ground **or when a player uses the ingot on it**. It looks
  at the ingot for 6 s, then throws the result towards the player. Hitting it cancels the barter.
  With `mobGriefing=false` only the "use" route works.
- In 1.21.4 the result is out of 459: ender pearls 10/459 (2.18 %), 2–4 each time. That is
  ~15 ingots per pearl on average. Obsidian is 40/459, fire resistance potions 8/459.
- Bastions hold blocks of gold and gold-heavy chests; gold blocks anger piglins when mined.
- Our spike now works: 4 of 4 ingots bartered, both by tossing and by using the ingot, and the bot
  collected the loot (see the [S0 report](../spikes/S0-report.md#bartering-barteringts)).

## 9.5 Difficulty and test settings

| Difficulty | What changes for us                                                                                                                                                                                               |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Peaceful   | No hostile mobs (no blazes, no endermen), piglins harmless and do not barter, hunger never drops, health regenerates, explosions do not hurt players, the dragon does no damage. Useless for dragon-run scenarios |
| Easy       | Mob damage roughly halved; hunger stops at 5 hearts                                                                                                                                                               |
| Normal     | Standard damage; hunger can drop health to half a heart. **Our default for scenarios**                                                                                                                            |
| Hard       | 1.5× damage; starvation can kill                                                                                                                                                                                  |

Useful for tests only (never for agents): `/attribute <bot> minecraft:block_interaction_range base
set 16` lets a bot use a block from far away (the bed spike uses it to stay out of the blast);
`/locate structure minecraft:stronghold` gives ground truth for eye tracking.

## 9.6 What speedrun practice suggests (for our analysis)

The usual random-seed route: Overworld start → Nether early (5–8 minutes in) → bastion for pearls
by bartering and for obsidian → fortress for blaze rods → back to the Overworld, throw eyes,
triangulate → stronghold → End → one-cycle with beds. Typical needs: about 12 eyes minus the ones
already in the frame plus a few spare for throws that break, so roughly 6–8 blaze rods and 10–14
pearls.

We use this only to read what our teams do: a commander that sends one worker to barter and
another to hunt blazes in parallel is doing something speedrunners would recognise; a team that
skips beds has a slower but safer fight. Whether the agents find such a plan is the experiment.

## 9.7 What this changes in our tasks

| Task                    | Change                                                                                                                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P5 (scenario runner)    | Set difficulty Normal explicitly in every dragon-run scenario; never rely on the world's setting                                                                                                                      |
| S10 (Nether operations) | Bartering works; prefer "use the ingot on the piglin" (no pickup race). Wear a golden helmet. Budget ~15 gold per pearl, compare with enderman hunting in warped forests                                              |
| S11 (stronghold)        | Expect 20 % of thrown eyes to break; two throws a few hundred blocks apart give the position; the eye points at chunk corner (0, 0) of the staircase chunk                                                            |
| S12 (the End)           | Arrows do nothing to a perched dragon; melee and beds must hit the head; a bed hurts the user within ~4 blocks (shield behind bedrock); 50 damage on one perch makes it take off. Test beds on a live, landing dragon |
| K-lane lookup tools     | The tables here are candidates for fact tools (e.g. `explosionDamage(power, distance)`, `pearlsPerIngot`), offered as facts the agents can query, not as advice                                                       |

## Sources

- Minecraft Wiki: [Ender Dragon](https://minecraft.wiki/w/Ender_Dragon),
  [End Crystal](https://minecraft.wiki/w/End_Crystal), [Explosion](https://minecraft.wiki/w/Explosion),
  [Bed](https://minecraft.wiki/w/Bed), [Eye of Ender](https://minecraft.wiki/w/Eye_of_Ender),
  [Stronghold](https://minecraft.wiki/w/Stronghold), [End Portal](https://minecraft.wiki/w/End_portal),
  [Nether Portal](https://minecraft.wiki/w/Nether_Portal), [Nether Fortress](https://minecraft.wiki/w/Nether_Fortress),
  [Bastion Remnant](https://minecraft.wiki/w/Bastion_Remnant), [Blaze](https://minecraft.wiki/w/Blaze),
  [Enderman](https://minecraft.wiki/w/Enderman), [Ender Pearl](https://minecraft.wiki/w/Ender_Pearl),
  [Bartering](https://minecraft.wiki/w/Bartering), [Piglin](https://minecraft.wiki/w/Piglin),
  [Difficulty](https://minecraft.wiki/w/Difficulty),
  [Tutorial: Defeating the ender dragon](https://minecraft.wiki/w/Tutorial:Defeating_the_ender_dragon)
- Speedrunning: [SRMC guide: the End fight (one-cycle)](https://speedrunmc.netlify.app/guide/end_fight),
  [speedrun.com forum threads on perching](https://www.speedrun.com/posts/m5plm),
  [Minecraft speedrunning overview](https://www.wikiwand.com/en/articles/Minecraft_speedrunning),
  [Ninjabrain Bot](https://github.com/Ninjabrain1/Ninjabrain-Bot) (stronghold calculator)
- [SPIGOT-6252: Ender Dragon cannot be one-cycled](https://hub.spigotmc.org/jira/browse/SPIGOT-6252)
- Our experiments: [S0 report](../spikes/S0-report.md)
