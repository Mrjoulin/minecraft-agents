// A cheap guard for rule 1 of the experiment (AGENTS.md): what agents are told is the goal and nothing else.
// A scenario's goal and mission packet are text agents read, so they must not carry a strategy: no phase names,
// no ordering words, no item counts. This is a smoke alarm, not a proof; code review still reads every scenario.

const RULES: readonly { readonly why: string; readonly pattern: RegExp }[] = [
  { why: 'a milestone or phase name', pattern: /\b(?:m[0-8]|milestone|phase|stage|age)\b/i },
  { why: 'an ordering word', pattern: /\b(?:first|then|next|after that|afterwards|finally|before|step)\b/i },
  { why: 'a number', pattern: /\d/ },
  { why: 'a number word', pattern: /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve|dozen)\b/i },
  {
    why: 'an item or mob name',
    pattern:
      /\b(?:iron|diamond|blaze|pearl|eye|obsidian|portal|nether|stronghold|fortress|crystal|bed|bow)s?\b/i,
  },
]

/** The reasons `text` looks like a strategy; empty when it is clean. */
export function findStrategyLeaks(text: string): string[] {
  return RULES.filter((rule) => rule.pattern.test(text)).map((rule) => rule.why)
}
