import { describe, expect, it } from "vitest";
import {
  DEFAULT_BACKGROUND_COLORS,
  MAX_BACKGROUND_COLORS,
  paletteFor,
  useBackgroundPalette,
} from "./backgroundPalette";

describe("background palette", () => {
  it("shows the default colours when there are no custom picks", () => {
    expect(paletteFor([])).toEqual([...DEFAULT_BACKGROUND_COLORS]);
  });

  it("puts a custom colour first and pushes the last default out", () => {
    const palette = paletteFor(["#123456"]);
    expect(palette).toHaveLength(MAX_BACKGROUND_COLORS);
    expect(palette[0]).toBe("#123456");
    expect(palette).not.toContain(DEFAULT_BACKGROUND_COLORS[MAX_BACKGROUND_COLORS - 1]);
  });

  it("keeps the newest custom colours and caps the row", () => {
    const recent = ["#111111", "#222222", "#333333", "#444444", "#555555", "#666666"];
    const palette = paletteFor(recent);
    expect(palette).toHaveLength(MAX_BACKGROUND_COLORS);
    expect(palette).toEqual(recent);
    expect(paletteFor(["#777777", ...recent])).toEqual(["#777777", "#111111", "#222222", "#333333", "#444444", "#555555"]);
  });

  it("keeps the active custom colour selectable even when it is not in the recent list", () => {
    const recent = ["#111111", "#222222", "#333333", "#444444"];
    const palette = paletteFor(recent, "#abcdef");
    expect(palette).toContain("#abcdef");
    expect(palette).toHaveLength(MAX_BACKGROUND_COLORS);
  });

  it("remembers only custom colours and moves the picked one to the front", () => {
    useBackgroundPalette.setState({ recent: [] });
    const store = useBackgroundPalette.getState();
    store.remember(DEFAULT_BACKGROUND_COLORS[0]);
    expect(useBackgroundPalette.getState().recent).toEqual([]);
    store.remember("#ABCDEF");
    store.remember("#123456");
    store.remember("#abcdef");
    expect(useBackgroundPalette.getState().recent).toEqual(["#abcdef", "#123456"]);
  });
});
