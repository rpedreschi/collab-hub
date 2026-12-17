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

// ---------------------------------------------------------------- reactions

export type ReactionValue = "love" | "fine" | "no";
export interface Reaction {
  memberId: string;
  optionId: string;
  value: ReactionValue;
}

export interface OptionScore {
  optionId: string;
  love: number;
  fine: number;
  no: number;
  score: number; // love = 2, fine = 1; any "no" is a veto
  vetoed: boolean;
}

/**
 * Decide from love / fine / no reactions.
 * - unanimous: exactly one option everyone loves.
 * - majority: the best-scoring option nobody vetoed, loved by more than half,
 *   and strictly ahead of every other unvetoed option.
 * - split: anything else (the AI then suggests a compromise).
 * `tally` is each option's score, for display.
 */
export function tallyReactions(reactions: Reaction[], optionIds: string[]): TallyOutcome & { scores: OptionScore[] } {
  const people = new Set(reactions.map((r) => r.memberId)).size;
  const scores: OptionScore[] = optionIds.map((optionId) => {
    const rs = reactions.filter((r) => r.optionId === optionId);
    const love = rs.filter((r) => r.value === "love").length;
    const fine = rs.filter((r) => r.value === "fine").length;
    const no = rs.filter((r) => r.value === "no").length;
    return { optionId, love, fine, no, score: love * 2 + fine, vetoed: no > 0 };
  });
  const tally = Object.fromEntries(scores.map((s) => [s.optionId, s.score]));
  if (people === 0) return { kind: "split", tally, scores };

  const allLove = scores.filter((s) => s.love === people);
  if (allLove.length === 1) return { kind: "unanimous", optionId: allLove[0].optionId, tally, scores };

  const open = scores.filter((s) => !s.vetoed).sort((a, b) => b.score - a.score);
  const [top, second] = open;
  if (top && top.love * 2 > people && (!second || top.score > second.score))
    return { kind: "majority", optionId: top.optionId, tally, scores };
  return { kind: "split", tally, scores };
}

/** A member's single favourite (their only "love"), used to combine with tiebreaker picks. */
export function favourites(reactions: Reaction[]): Map<string, string> {
  const loves = new Map<string, string[]>();
  for (const r of reactions) if (r.value === "love") loves.set(r.memberId, [...(loves.get(r.memberId) ?? []), r.optionId]);
  return new Map([...loves].filter(([, ids]) => ids.length === 1).map(([m, ids]) => [m, ids[0]]));
}

// ---------------------------------------------------------------- parts

export interface PartReaction {
  memberId: string;
  choiceId: string;
  value: ReactionValue;
}

/**
 * Settle each part from everyone's reactions. Choices anyone said no to are
 * out. Of the rest, keep the best liked (love 2, fine 1); keep all tied ones.
 * One left: "agreed". Several: "either". None (all vetoed, or no choices): "open".
 */
export function agreeParts(
  parts: { id: string; question: string; choices: { id: string; text: string }[] }[],
  reactions: PartReaction[],
): { partId: string; question: string; status: "agreed" | "either" | "open"; kept: { id: string; text: string }[] }[] {
  return parts.map((p) => {
    const scored = p.choices.map((c) => {
      const rs = reactions.filter((r) => r.choiceId === c.id);
      return {
        choice: c,
        vetoed: rs.some((r) => r.value === "no"),
        score: rs.reduce((n, r) => n + (r.value === "love" ? 2 : r.value === "fine" ? 1 : 0), 0),
      };
    });
    const alive = scored.filter((x) => !x.vetoed);
    if (!alive.length) return { partId: p.id, question: p.question, status: "open" as const, kept: [] };
    const best = Math.max(...alive.map((x) => x.score));
    const kept = alive.filter((x) => x.score === best).map((x) => x.choice);
    return { partId: p.id, question: p.question, status: kept.length === 1 ? ("agreed" as const) : ("either" as const), kept };
  });
}
