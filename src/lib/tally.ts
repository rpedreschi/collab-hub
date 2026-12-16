// Pure vote-counting logic, kept separate so it is easy to unit test.

export type TallyOutcome =
  | { kind: "unanimous"; optionId: string; tally: Record<string, number> }
  | { kind: "majority"; optionId: string; tally: Record<string, number> }
  | { kind: "split"; tally: Record<string, number> };

export function tallyPicks(optionIds: string[]): TallyOutcome {
  const tally: Record<string, number> = {};
  for (const id of optionIds) tally[id] = (tally[id] ?? 0) + 1;
  const total = optionIds.length;
  if (total === 0) return { kind: "split", tally };

  const entries = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  const [topId, topCount] = entries[0];
  if (entries.length === 1) return { kind: "unanimous", optionId: topId, tally };
  // Strict majority: more than half of the people who picked.
  if (topCount * 2 > total) return { kind: "majority", optionId: topId, tally };
  return { kind: "split", tally };
}
