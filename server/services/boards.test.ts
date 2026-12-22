import { describe, expect, it } from "vitest";
import { nextCopyTitle } from "./boards";

describe("nextCopyTitle", () => {
  it("uses Copy 1 for the first copy and numbers up", () => {
    expect(nextCopyTitle("Lesson", [])).toBe("Lesson Copy 1");
    expect(nextCopyTitle("Lesson", ["Lesson Copy 1"])).toBe("Lesson Copy 2");
    expect(nextCopyTitle("Lesson", ["Lesson Copy 1", "Lesson Copy 2", "Other"])).toBe("Lesson Copy 3");
  });

  it("takes the first free number and ignores copies of other boards", () => {
    expect(nextCopyTitle("Lesson", ["Lesson Copy 2"])).toBe("Lesson Copy 1");
    expect(nextCopyTitle("Lesson", ["Other Copy 1", "Other Copy 2", "Lesson"])).toBe("Lesson Copy 1");
  });

  it("does not stack the Copy suffix when duplicating a copy", () => {
    expect(nextCopyTitle("Lesson Copy 1", ["Lesson Copy 1"])).toBe("Lesson Copy 2");
  });

  it("compares titles case-insensitively", () => {
    expect(nextCopyTitle("lesson", ["LESSON COPY 1"])).toBe("lesson Copy 2");
  });
});
