import { describe, expect, it } from "vitest";
import type { MatchAttempt } from "@shared/types";
import { canAttemptRight, flashesOnSide } from "./matchingView";

const none = new Set<string>();

describe("matching view rules", () => {
  it("lets a right item match the selected left item even when their shared pair id is equal", () => {
    // The correct partner has the same id as the selected left item — the common case that used to be ignored.
    expect(canAttemptRight("p1", "p1", none)).toBe(true);
    expect(canAttemptRight("p1", "p2", none)).toBe(true);
    expect(canAttemptRight(null, "p1", none)).toBe(false);
    expect(canAttemptRight("p1", "p1", new Set(["p1"]))).toBe(false);
    expect(canAttemptRight("p1", "p2", new Set(["p1"]))).toBe(false);
  });

  it("flashes only the clicked left and right items of a wrong attempt", () => {
    const attempt: MatchAttempt = { leftId: "p1", rightId: "p2", correct: false, at: 10 };
    expect(flashesOnSide(attempt, "p1", "left")).toBe(true);
    expect(flashesOnSide(attempt, "p2", "right")).toBe(true);
    // The other column shares pair ids but must stay calm.
    expect(flashesOnSide(attempt, "p1", "right")).toBe(false);
    expect(flashesOnSide(attempt, "p2", "left")).toBe(false);
    expect(flashesOnSide(attempt, "p3", "left")).toBe(false);
  });

  it("never flashes a correct attempt or no attempt", () => {
    const correct: MatchAttempt = { leftId: "p1", rightId: "p1", correct: true, at: 10 };
    expect(flashesOnSide(correct, "p1", "left")).toBe(false);
    expect(flashesOnSide(correct, "p1", "right")).toBe(false);
    expect(flashesOnSide(null, "p1", "left")).toBe(false);
  });
});
