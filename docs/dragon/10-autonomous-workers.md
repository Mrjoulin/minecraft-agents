# 10. Autonomous workers (A7)

The `autonomous` variant (`teamMode: autonomous` in `sim/variants.ts`) changes how workers think and
how the commander orders them. The `classic` team (A3 worker mind, A4 commander) stays as it is, so the
two can be compared with `npm run sim -- report --by variant`.

## Why

The live m0 demo run of 2026-12-09 (`m0-camp-20261209-141440-f04m`, 9 game minutes, nothing reached)
showed the classic team spending most of its time waiting:

- Workers are never told the team goal. Without a mission they can only say "I have no task right now"
  and wait. All three did that for the first 51 s while the commander wrote its first strategy.
- The commander re-planned on those early asks and handed out new versions of the same tasks. Each
  hand-over began with "Wait where you are, I am coming to you", which cancelled the work the worker
  had just started. Bram started collecting logs at 76 s and did his first real step at 291 s.
- Workers plan up to 12 skill calls in one go, from inventory and memory only. They cannot see stone,
  animals, teammates or their own health, so plans fail on the first step that assumes the wrong world.
- Status reports were spoken after nearly every step ("t1 is running: 0 of 10 steps done").
- None of the speech reached the game chat: only `npm run demo` mirrors it.

Body bugs found in the same run are fixed separately (see the PR): nyctophobes refused to dig in
daylight, a terrain hazard kept Lina in a flee loop, buried stone had no path, the commander drowned
twice, and agents always read "about 5 min until sunset" because the demo freezes the sun at noon.

## The design

**The commander gives intent, not a task list.** An order says what the worker is responsible for and
why ("Lina, you handle food and wool: we need beds and full bellies before we leave camp"). It lasts
until the commander changes it. The commander walks to a worker only when it has a new or changed
order, never asks a busy worker to stand still, and does not follow workers around between reviews.
Orders still count only in person (rule 5) and still go through the mission bus.

**Workers decide one action at a time.** Each decision the worker's LLM sees what a player would see:
the team goal, its current order and the commander's latest words, health, food, time of day, what it
carries, what is around it (blocks, animals, mobs, teammates), places it knows, and what it did recently
with the results. It picks one skill call, runs it, and looks again. Failures are seen right away
instead of after a twelve-step plan.

**Workers take initiative.** With no order, or with its order done, a worker chooses useful work toward
the goal itself and says what it is doing. A new order in person always wins. Persona refusals and the
non-disclosure guard work as before (rule 6).

**Workers talk like teammates.** They speak when they start something new, finish it, need something or
hear something addressed to them, not after every step. Formal status reports go to the commander
when it is within talk range.

## What does not change

- The goal is still the only instruction (rule 1): workers are told the goal too, nothing more.
- Code gives facts, never strategy (rule 2). The worker prompt states senses, not advice.
- Milestones stay hidden (rule 3); information boundaries and proximity stay as they are (rules 4, 5).
- The shared contracts (`src/contracts/`) do not change: an order is still a mission packet whose
  task objective the worker reads as intent.
