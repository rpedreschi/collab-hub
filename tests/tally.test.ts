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
import { agreeParts } from "../src/lib/tally";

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

describe("agreeParts", () => {
  const parts = [
    { id: "P1", question: "Which area?", choices: [{ id: "P1C1", text: "Oakland" }, { id: "P1C2", text: "SF" }, { id: "P1C3", text: "Berkeley" }] },
    { id: "P2", question: "Price?", choices: [{ id: "P2C1", text: "$" }, { id: "P2C2", text: "$$" }] },
  ];
  const r = (memberId: string, choiceId: string, value: "love" | "fine" | "no") => ({ memberId, choiceId, value });

  it("agrees on the best liked choice nobody vetoed", () => {
    const out = agreeParts(parts, [
      r("a", "P1C1", "love"), r("b", "P1C1", "fine"),
      r("a", "P1C2", "love"), r("b", "P1C2", "no"),
      r("a", "P1C3", "fine"), r("b", "P1C3", "fine"),
    ]);
    expect(out[0].status).toBe("agreed");
    expect(out[0].kept.map((c) => c.text)).toEqual(["Oakland"]);
  });

  it("keeps ties as 'either', and all-vetoed as 'open'", () => {
    const out = agreeParts(parts, [
      r("a", "P1C1", "fine"), r("a", "P1C2", "fine"), r("a", "P1C3", "no"),
      r("a", "P2C1", "no"), r("b", "P2C2", "no"),
    ]);
    expect(out[0].status).toBe("either");
    expect(out[0].kept.map((c) => c.text)).toEqual(["Oakland", "SF"]);
    expect(out[1]).toMatchObject({ status: "open", kept: [] });
  });
});
