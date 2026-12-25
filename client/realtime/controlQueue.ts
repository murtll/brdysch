import type { Id, WidgetAction } from "@shared/types";
import type { MutAck } from "@shared/socket";

// Settings edits fire on every keystroke or spinner step. One control per element is in flight at a
// time; a burst collapses to its latest action so an older full-list snapshot never lands last.
type Send = (elementId: Id, action: WidgetAction) => Promise<MutAck>;

interface Queue {
  running: boolean;
  next: WidgetAction | null;
  waiters: ((ack: MutAck) => void)[];
}

export function createControlQueue(send: Send): (elementId: Id, action: WidgetAction) => Promise<MutAck> {
  const queues = new Map<Id, Queue>();

  const drain = (elementId: Id, queue: Queue, current: WidgetAction, done: (ack: MutAck) => void) => {
    void send(elementId, current).then((ack) => {
      const next = queue.next;
      if (next !== null) {
        queue.next = null;
        drain(elementId, queue, next, done);
        return;
      }
      queues.delete(elementId);
      done(ack);
      const waiters = queue.waiters;
      queue.waiters = [];
      for (const waiter of waiters) waiter(ack);
    });
  };

  return (elementId, action) =>
    new Promise<MutAck>((resolve) => {
      const existing = queues.get(elementId);
      if (existing !== undefined) {
        existing.next = action;
        existing.waiters.push(resolve);
        return;
      }
      const queue: Queue = { running: true, next: null, waiters: [] };
      queues.set(elementId, queue);
      drain(elementId, queue, action, resolve);
    });
}
