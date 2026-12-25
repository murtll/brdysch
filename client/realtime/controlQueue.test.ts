import { describe, expect, it } from "vitest";

import type { MutAck } from "@shared/socket";
import type { Id, WidgetAction } from "@shared/types";
import { createControlQueue } from "@/realtime/controlQueue";

function deferred() {
  let resolve!: (ack: MutAck) => void;
  const promise = new Promise<MutAck>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("controlQueue", () => {
  it("sends one control at a time and collapses a burst to its latest action", async () => {
    const sent: WidgetAction[] = [];
    const gates: ReturnType<typeof deferred>[] = [];
    const queue = createControlQueue((_id: Id, action: WidgetAction) => {
      sent.push(action);
      const gate = deferred();
      gates.push(gate);
      return gate.promise;
    });

    const actions: WidgetAction[] = [1, 2, 3].map((maxAttempts) => ({
      type: "fill-gaps.setMaxAttempts",
      maxAttempts,
    }));
    const results = actions.map((action) => queue("el", action));
    expect(sent).toEqual([actions[0]]);

    gates[0]!.resolve({ ok: true, rev: 1 });
    await Promise.resolve();
    await Promise.resolve();
    // The burst collapsed: only the newest action follows the in-flight one.
    expect(sent).toEqual([actions[0], actions[2]]);
    gates[1]!.resolve({ ok: true, rev: 2 });
    await Promise.all(results);
    expect(await results[2]).toEqual({ ok: true, rev: 2 });
  });

  it("keeps separate elements independent and reports a rejected final send", async () => {
    const sent: string[] = [];
    const queue = createControlQueue(async (id: Id) => {
      sent.push(id);
      return { ok: false, error: "conflict" };
    });
    const [a, b] = await Promise.all([queue("a", { type: "fill-gaps.setMaxAttempts", maxAttempts: 2 }), queue("b", { type: "fill-gaps.setMaxAttempts", maxAttempts: 3 })]);
    expect(sent.sort()).toEqual(["a", "b"]);
    expect(a).toEqual({ ok: false, error: "conflict" });
    expect(b).toEqual({ ok: false, error: "conflict" });
  });
});
