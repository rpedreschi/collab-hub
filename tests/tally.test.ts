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
