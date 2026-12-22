import { describe, expect, it, vi } from "vitest";

vi.mock("@/api/boards", () => ({
  duplicateBoard: vi.fn(async () => ({ id: "b2", title: "Board Copy 1", ownerId: "u1", rev: 0, createdAt: 1, updatedAt: 1 })),
  deleteBoard: vi.fn(async () => undefined),
}));

import { duplicateBoard } from "@/api/boards";
import { deleteBoardAction, duplicateBoardWithToast } from "./boardActions";

describe("boardActions", () => {
  it("toasts the copy title with a link to the new board", async () => {
    const pushToast = vi.fn();
    const copy = await duplicateBoardWithToast("b1", pushToast);
    expect(duplicateBoard).toHaveBeenCalledWith("b1");
    expect(copy).toEqual({ id: "b2", title: "Board Copy 1" });
    expect(pushToast).toHaveBeenCalledWith('Board copied as "Board Copy 1".', "info", {
      label: "Open copy",
      to: "/b/b2",
    });
  });

  it("deletes through the board API", async () => {
    await expect(deleteBoardAction("b1")).resolves.toBeUndefined();
  });
});
