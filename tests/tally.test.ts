import { describe, expect, it } from "vitest";
import { tallyPicks } from "@/lib/tally";

describe("tallyPicks", () => {
  it("unanimous when everyone picks the same", () => {
    expect(tallyPicks(["a", "a"]).kind).toBe("unanimous");
  });
  it("2-person split goes to compromise", () => {
    expect(tallyPicks(["a", "b"]).kind).toBe("split");
  });
  it("strict majority wins", () => {
    const r = tallyPicks(["a", "a", "b"]);
    expect(r).toMatchObject({ kind: "majority", optionId: "a" });
  });
  it("plurality without majority is a split", () => {
    expect(tallyPicks(["a", "a", "b", "c"]).kind).toBe("split");
  });
  it("no picks is a split", () => {
    expect(tallyPicks([]).kind).toBe("split");
  });
});

import { tallyReactions } from "@/lib/tally";
const R = (memberId: string, optionId: string, value: "love" | "fine" | "no") => ({ memberId, optionId, value });

describe("tallyReactions", () => {
  it("one option everyone loves is unanimous", () => {
    const r = tallyReactions([R("r", "a", "love"), R("r", "b", "fine"), R("n", "a", "love"), R("n", "b", "no")], ["a", "b"]);
    expect(r).toMatchObject({ kind: "unanimous", optionId: "a" });
  });
  it("two options everyone loves is a split (needs narrowing)", () => {
    const r = tallyReactions([R("r", "a", "love"), R("r", "b", "love"), R("n", "a", "love"), R("n", "b", "love")], ["a", "b"]);
    expect(r.kind).toBe("split");
  });
  it("a veto knocks an option out of majority", () => {
    const r = tallyReactions(
      [R("r", "a", "love"), R("n", "a", "love"), R("t", "a", "no"), R("r", "b", "fine"), R("n", "b", "fine"), R("t", "b", "love")],
      ["a", "b"],
    );
    expect(r.kind).toBe("split");
  });
  it("majority: loved by most, no veto, clearly ahead", () => {
    const r = tallyReactions(
      [R("r", "a", "love"), R("n", "a", "love"), R("t", "a", "fine"), R("r", "b", "fine"), R("n", "b", "no"), R("t", "b", "love")],
      ["a", "b"],
    );
    expect(r).toMatchObject({ kind: "majority", optionId: "a" });
  });
  it("2-person love/no on opposite options is a split", () => {
    const r = tallyReactions([R("r", "a", "love"), R("r", "b", "no"), R("n", "a", "no"), R("n", "b", "love")], ["a", "b"]);
    expect(r.kind).toBe("split");
  });
});

import { entryWithFollowups } from "../src/lib/followups";

describe("entryWithFollowups", () => {
  it("adds only answered follow-ups", () => {
    expect(entryWithFollowups("Dinner", [])).toBe("Dinner");
    const t = entryWithFollowups("Dinner", [
      { question: "Where?", answer: " Downtown " },
      { question: "Budget?", answer: null },
    ]);
    expect(t).toContain("Q: Where?\nA: Downtown");
    expect(t).not.toContain("Budget?");
  });
});
