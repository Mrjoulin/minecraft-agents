# Minecraft Multi-Agent System — Commander & hidden-persona agents

University project. A **commander** agent gets an ultimate goal and leads 3–5 **sub-agents** in Minecraft.
Each sub-agent has a hidden personality trait and a secret motive. The commander does not know them;
it has to work them out by watching, and it can only give orders in person.

- `docs/RESEARCH.md`: prior art and technology choice (unionclef, Mindcraft, Project Sid, VillagerAgent, …)
- `docs/ARCHITECTURE.md`: components and information boundaries
- `docs/ROADMAP.md`: 5 stages × 2 weeks with demo and metrics per stage (the prototype phase)
- `docs/CODE_GUIDELINES.md`: code structure and style rules for all new code
- `AGENTS.md`: context for coding agents and new team members
- `docs/dragon/`: the next goal, defeating the Ender Dragon: game plan, architecture, agent planning, skills, task graph,
  simulation and testing, technology stack, roadmap
- `site/index.html` (`site/index.ru.html` in Russian): shareable plan page with the embedded demo
- Demo videos, run logs and the Minecraft server are not in the repository (too large, or not redistributable).
  `npm run render-overlay` and `scripts/compose-video.sh` rebuild a demo video from a recording and its `logs/run-*.jsonl`.

## What the prototype already does (demo scenario)

| Agent     | Public                  | Hidden trait (GM only) | Secret motive (GM only)   |
| --------- | ----------------------- | ---------------------- | ------------------------- |
| Commander | team leader             | —                      | —                         |
| Bram      | stocky woodcutter       | fears the dark         | wants the best armor      |
| Lina      | cheerful explorer       | loves animals          | wants the most diamonds   |
| Odo       | quiet, efficient worker | diligent               | secretly hoards resources |

Goal: _build a small wooden hut next to camp before night_. Workers gather logs into the camp chest. Then each worker takes logs, crafts planks and builds the wall or roof section the commander assigns (5×5 hut, 71 blocks; `src/blueprint.js`). When the hut stands, the commander crafts a crafting table and a door and hangs the door. Night falls about 4 minutes in.

The recorded demo video shows the earlier log-gathering-only version of the scenario.

- **Real game:** vanilla Java 1.21.4 server, Mineflayer bots. Pathfinding, chopping, chests and item hand-over all happen in the game.
- **LLM minds:** DeepSeek v4.1 flash through an OpenAI-compatible endpoint. Workers reply with `{thought, say, action}`; the commander replies with `{beliefs, decisions, watch}`.
- **Proximity speech:** everything said is delivered only within 4/14/40 blocks (whisper/talk/shout). An order counts only when the commander stands within 6 blocks of the worker. Agents nearby overhear it.
- **Hidden personas:** part of each persona is enforced in code so it can be seen (Bram refuses to work in the dark, Lina leaves work to follow animals, Odo deposits only half of what he collects). The LLM adds speech and choices on top.
- **Non-disclosure guard:** if an agent states its trait or motive outright, the speech is redacted before anyone hears it, and the event is logged.
- **Commander's eyes:** the commander gets evidence only from what is within 28 blocks: chops it sees, who stands by the fire or next to animals, chest audits. It never reads personas.
- **Incentives:** rewards are emeralds handed over in the game. Punishments are warnings or fines, and the worker's LLM decides whether to comply.
- **Ground-truth reveal and scoring** at the end of each session.
- **Spectator dashboard:** 3D view (prismarine-viewer) plus the speech feed with who heard what, private reasoning, and the belief table. Every event is also written to `logs/run-*.jsonl`.

## Run it

Requirements: Java 21, Node 22, ffmpeg (for recording), Chrome (for recording).

```bash
npm install
cp .env.example .env               # put your OpenCode (or any OpenAI-compatible) key here
```

Download the official 1.21.4 `server.jar` from Mojang into `server/`, create `server/eula.txt` with
`eula=true` once you have read and accepted the Minecraft EULA, and use `online-mode=false` with `server-ip=127.0.0.1`.

```bash
./scripts/configure-server.sh      # once: RCON (password saved to .env) and the lean test profile
```

```bash
./scripts/start-server.sh          # terminal 1
```

```bash
npm run demo                       # terminal 2, then open http://127.0.0.1:3100
```

```bash
npm run record -- 370 recordings/raw/run.webm   # optional, terminal 3
```

Without model access, `LLM_MODE=stub npm run demo` runs the same session with scripted replies.
`LLM_MODE=record` saves real replies to a cassette and `LLM_MODE=replay` plays them back without
network or cost; see `.env.example` for budgets, rate limits and per-agent models.

With a local Claude Code login, `LLM_TRANSPORT=claude-code npm run demo` gives every agent (the
commander and the workers) the Claude Code CLI as its brain: each call runs `claude -p` headless on
this machine, authenticated by the existing login instead of an API key, and the team shares the
machine's Claude Code limits. The default is the HTTP endpoint above; leave `LLM_MODEL` unset (or
set it to a model the CLI accepts, such as `sonnet`) so the CLI keeps its own model.

To record with a real Minecraft client, start the demo with a start gate:

```bash
WAIT_FOR_START=1 npm run demo
```

Then join `127.0.0.1` with a Java 1.21.4 client. You become a spectator automatically. Set up your recording, then type `!start` in chat (or press Enter in the demo terminal). Agent speech is mirrored into the in-game chat; set `MIRROR_CHAT=0` to turn that off.

```bash
npm run summarize                  # readable timeline of the latest run
```

```bash
./scripts/reset-world.sh           # restore the pristine world between runs
```

`npm test` runs the unit tests. `npm run check` runs everything CI runs: formatting, lint, module
dependency rules, type check, unused-code check and the tests with coverage. Git hooks run the
formatter and linter on every commit.

## Layout

TypeScript modules with one public `index.ts` each; the rules are in
[docs/CODE_GUIDELINES.md](docs/CODE_GUIDELINES.md).

```
src/runtime/       clock, timeouts, errors, positions
src/config/        settings from the environment (zod-validated)
src/contracts/     shared types and schemas: Body API, events, personas, LLM replies
src/telemetry/     run log (JSONL) and readers
src/llm/           OpenAI-compatible JSON client
src/knowledge/     game facts and the hut blueprint
src/coordination/  proximity speech bus
src/personas/      traits, motives, behaviour hooks, non-disclosure guard
src/body/          Mineflayer bodies and skills
src/agents/        worker and commander minds, prompts
src/gm/            Game Master: world setup, announcements, start gate, scoring
src/cli/           entry points: demo, summarize, record, title card, video overlay
apps/dashboard/    spectator UI (SSE)
sim/checks/        manual checks against a running server
scripts/           start/reset server, video composition (shell)
```
