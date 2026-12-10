# Demo run: an assisted end-to-end game on a remote server

A demo run plays the whole dragon chain (M0 → M8) in one world while people watch in spectator
mode. It is **assisted**: easier world rules, and a stage the team does not reach within its budget is
handed over by the Game Master (team teleported to the next stage's start, next stage's kit given).
Every assist is logged as `gm.assist`, so the run shows which milestones the team reached on its own;
an assisted run never counts as success (AGENTS.md rules 3 and 7). Agents are told the goal and
nothing else; they are not told about the assists.

## 1. The machine

- Linux x64 (Ubuntu 22.04 or 24.04), 4+ cores, **16 GB RAM**, 20 GB disk. One Minecraft server takes
  2–3 GB, the four bots about 1.5 GB.
- Packages:

```bash
sudo apt update && sudo apt install -y openjdk-21-jre-headless git tmux build-essential libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev
```

- Node 22 (for example with nvm):

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash && . ~/.nvm/nvm.sh && nvm install 22
```

## 2. The code, the server jar and the world

```bash
git clone https://github.com/Mrjoulin/minecraft-agents.git && cd minecraft-agents && git checkout demo && npm ci
```

- Download the official **1.21.4** `server.jar` into `server/` yourself (Mojang's jar may not be
  redistributed), read the Minecraft EULA and create `server/eula.txt` with `eula=true`.
- Copy `.env` (the LLM key and `RCON_PASSWORD`) from your machine with `scp`, then `chmod 600 .env`.
  Never commit it. Add a cost cap to it, for example `LLM_MAX_CALLS=3000`.
- Start the jar once from `server/` so it writes `server.properties`, stop it with `stop`, then turn
  on RCON (it reuses `RCON_PASSWORD` from `.env`, or generates one):

```bash
cd server && java -Xmx2G -jar server.jar nogui
```

```bash
cd .. && ./scripts/configure-server.sh
```

- Copy the demo world from a machine that has it (faster and safer than rebuilding):

```bash
rsync -a worlds/pool-1 <user>@<host>:minecraft-agents/worlds/
```

Or rebuild it from its seed on the server: `npx tsx src/cli/worlds.ts build-missing`.

## 3. Network: who can join

The bots need the server in offline mode, so anyone who reaches the port can join under any name,
including `Commander`, and push a bot off the server. **Do not open the game port to the internet.**

- **Recommended: Tailscale.** Install it on the server and on each spectator's computer, in one
  tailnet. Run with `--public-host <the server's tailscale IP>`; spectators join that address.
- Otherwise: run with `--public-host 0.0.0.0` and allow the game port only from your colleagues' IP
  addresses in the firewall (`ufw allow from <ip> to any port 25600 proto tcp`).

Mission Control (live events, plans, the Plan view) listens on `127.0.0.1:3200` on the server. Start
it in its own tmux window with `npm run mission-control`, and open it through an SSH tunnel:

```bash
ssh -L 3200:127.0.0.1:3200 <user>@<host>
```

Then open http://127.0.0.1:3200.

## 4. Rehearsal (no LLM cost)

Run every stage for two game minutes with the scripted stub model. This proves servers, hand-overs,
teleports (Nether and End), checkpoints and spectator joins before money is spent:

```bash
npm run chain -- --player scenario --llm stub --world pool-1 --demo --public-host <ip> --view-distance 10 --continue-on-fail --stage-budgets m0=2,m1=2,m2=2,m3=2,m4=2,m5=2,m6=2,m7=2,m8=2 --port 25600 --rcon-port 25601
```

## 5. The live run

Start it inside `tmux` so it survives a dropped SSH connection:

```bash
tmux new -s demo
```

```bash
LLM_TIMEOUT_MS=120000 npm run chain -- --player scenario --llm record --world pool-1 --variant autonomous-personas-none --demo --public-host <ip> --view-distance 10 --continue-on-fail --stage-budgets m0=15,m1=20,m2=25,m3=20,m4=15,m5=25,m6=25,m7=30,m8=30 --port 25600 --rcon-port 25601
```

`--variant autonomous-personas-none` runs the autonomous team (A7, [design](dragon/10-autonomous-workers.md)):
workers take orders as intent, pick each action from what they see, and find work themselves; no personas, so
the run shows the team at work. Leave `--variant` out for the classic team. `LLM_TIMEOUT_MS=120000` gives the
commander's first strategy call time to finish: it took over 60 s in the 2026-12-09 runs and timed out twice.
Agents' speech shows in the game chat during a demo run.

Try the camp stage alone first (about 12 game minutes when it works; it passed on 2026-12-09 in 11.3):

```bash
LLM_TIMEOUT_MS=120000 npm run sim -- run m0-camp --world pool-1 --variant autonomous-personas-none --demo --public-host <ip> --llm record --port 25600 --rcon-port 25601
```

At most about 3.5 hours (one game minute is one real minute). Each stage saves a checkpoint when it
ends and prints its name. Run logs and LLM tapes are in `runs/<id>/`, chain results in
`logs/chains/`.

- **Restart a broken stage** from the last good checkpoint (Ctrl-C stops the chain and its server):

```bash
LLM_TIMEOUT_MS=120000 npm run chain -- --player scenario --llm record --world pool-1 --variant autonomous-personas-none --demo --public-host <ip> --view-distance 10 --continue-on-fail --stages m6,m7,m8 --from-checkpoint <name printed at the end of m5> --port 25600 --rcon-port 25601
```

- **Save a checkpoint now**, during a stage: write
  `{"kind":"checkpoint","at":"<ISO time>"}` to a file in `runs/<id>/requests/`.

After the run:

```bash
npm run sim -- report runs/<run id>
```

## 6. For spectators

- Minecraft **Java 1.21.4** client (choose the version in the launcher), connect to `<ip>:25600`.
- You are put into spectator mode and next to the team a moment after joining. Between stages the
  server restarts for a few seconds: reconnect.
- **To teleport and change game mode yourself**, start the run with `--ops <your names>` (comma-separated,
  e.g. `--ops matthew,anna`). Those players become operators when they join, with permission level 2:
  `/tp`, `/gamemode`, `/give` and `/time` work, `/stop`, `/op` and `/ban` do not. The server is in offline
  mode, so anyone who knows the address can join under one of those names: keep the port closed to others
  (Tailscale or a firewall). Changing the world (giving items, breaking blocks, leaving spectator mode near
  the agents) changes the run.
- Agents' speech appears in the game chat. Do not type in chat yourself; agents do not read it, but it
  clutters the run log and the recording.
- The agents' plans and status are in Mission Control.

## What to expect

No live team has reached M1 on its own yet, the trip from camp to the stronghold is 0 of 3, and the
scripted End fight is 0 of 1. Expect assisted hand-overs early, and at M7 and M8. The demo world
rules (Easy, keepInventory, always day, immediate respawn, no phantoms) remove the main causes of
death seen in live runs: nights, and lost kits.
