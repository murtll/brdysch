// Pure view rules for the matching widget: left/right columns share pair ids, so every check must
// name the side it is about.

import type { Id, MatchAttempt } from "@shared/types";

export type MatchSide = "left" | "right";

/** A right item can be tried when a left item is pending and neither side is solved yet. */
export function canAttemptRight(
  selectedLeft: Id | null,
  rightId: Id,
  resolved: ReadonlySet<Id>,
): boolean {
  // The correct partner has the same pair id as the selected left item; that must not look like a deselect.
  return selectedLeft !== null && !resolved.has(rightId) && !resolved.has(selectedLeft);
}

/** Whether a wrong attempt should flash red on this side of this pair only. */
export function flashesOnSide(attempt: MatchAttempt | null, pairId: Id, side: MatchSide): boolean {
  if (attempt === null || attempt.correct) return false;
  return side === "left" ? attempt.leftId === pairId : attempt.rightId === pairId;
}
