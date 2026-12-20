import { beforeEach, describe, expect, it } from "vitest";

const storage = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value);
    },
  },
};

const { MAX_RECENT_COLORS, useColorHistory } = await import("./colorHistory");

describe("colorHistory", () => {
  beforeEach(() => {
    storage.clear();
    useColorHistory.setState({ recent: [] });
  });

  it("keeps the last six distinct colours, newest first", () => {
    const { remember } = useColorHistory.getState();
    for (const color of ["#111111", "#222222", "#333333", "#444444", "#555555", "#666666", "#777777"]) {
      remember(color);
    }
    expect(useColorHistory.getState().recent).toEqual([
      "#777777",
      "#666666",
      "#555555",
      "#444444",
      "#333333",
      "#222222",
    ]);
    expect(useColorHistory.getState().recent).toHaveLength(MAX_RECENT_COLORS);
  });

  it("moves a repeated colour to the front and normalises case", () => {
    const { remember } = useColorHistory.getState();
    remember("#111111");
    remember("#222222");
    remember("#111111");
    expect(useColorHistory.getState().recent).toEqual(["#111111", "#222222"]);
  });

  it("keeps one entry per RGB, replacing it with the latest opacity", () => {
    const { remember } = useColorHistory.getState();
    remember("#112233");
    remember("#11223380");
    remember("#445566");
    remember("#11223333");
    expect(useColorHistory.getState().recent).toEqual(["#11223333", "#445566"]);
  });

  it("ignores non-hex values", () => {
    const { remember } = useColorHistory.getState();
    remember("red");
    remember("#xyz");
    expect(useColorHistory.getState().recent).toEqual([]);
  });
});
