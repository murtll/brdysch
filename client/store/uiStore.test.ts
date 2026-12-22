import { describe, expect, it } from "vitest";
import { useUiStore } from "./uiStore";

describe("draw tool settings", () => {
  it("keeps the stroke style and width that the next arrow or freehand is created with", () => {
    const ui = useUiStore.getState();
    expect(ui.drawStrokeDash).toBe("solid");
    expect(ui.drawStrokeWidth).toBe(2);

    ui.setDrawStrokeDash("dotted");
    ui.setDrawStrokeWidth(6);
    ui.setArrowKind("none");
    expect(useUiStore.getState()).toMatchObject({
      drawStrokeDash: "dotted",
      drawStrokeWidth: 6,
      arrowKind: "none",
    });
  });
});

describe("sidebar position", () => {
  it("switches the docked edge and persists it in localStorage", () => {
    const storage = new Map<string, string>();
    (globalThis as unknown as { window: unknown }).window = {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storage.set(key, value);
        },
      },
      setTimeout: globalThis.setTimeout,
    };
    const ui = useUiStore.getState();
    expect(ui.sidebarPosition).toBe("left");

    ui.setSidebarPosition("bottom");
    expect(useUiStore.getState().sidebarPosition).toBe("bottom");
    expect(storage.get("brdysch.sidebarPosition")).toBe("bottom");
  });
});
