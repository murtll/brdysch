import { STICKY_COLORS } from "@shared/constants";
import type { Element, ElementPatch, Id, StickyElement } from "@shared/types";

export const MAX_HISTORY_ENTRIES = 100;

export interface HistoryStep {
  id: Id;
  before: Element | null;
  after: Element | null;
}

export interface HistoryEntry {
  steps: HistoryStep[];
  coalesceKey?: string;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === "object") {
    if (Array.isArray(b)) return false;
    const objA = a as Record<string, unknown>;
    const objB = b as Record<string, unknown>;
    const keysA = Object.keys(objA).filter((k) => objA[k] !== undefined);
    const keysB = Object.keys(objB).filter((k) => objB[k] !== undefined);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(objB, key)) return false;
      if (!deepEqual(objA[key], objB[key])) return false;
    }
    return true;
  }
  return false;
}

function defaultMissingDataField(key: string, target: Element): unknown {
  switch (key) {
    case "fontFamily":
      return "sans";
    case "nowrap":
      return true;
    case "locked":
    case "pinned":
      return false;
    case "visibility":
      return "everyone";
    case "lineHeight":
      return target.kind === "sticky" ? 1.375 : 1.35;
    case "fontSize":
      return target.kind === "table" ? 14 : target.kind === "sticky" ? 16 : 24;
    case "align":
      return target.kind === "sticky" || target.kind === "shape" ? "center" : "left";
    case "vAlign":
      return "middle";
    case "fillEnabled":
    case "strokeEnabled":
      return true;
    case "strokeDash":
      return "solid";
    case "radius":
      return 0;
    case "radiusUnit":
      return "px";
    case "marks":
    case "lists":
      return [];
    case "crop":
      return { x: 0, y: 0, width: 1, height: 1 };
    case "textColor":
      return "#111827";
    case "fill":
      if (target.kind === "sticky") {
        return STICKY_COLORS[(target as StickyElement).data.color];
      }
      if (target.kind === "table") {
        return "#ffffff";
      }
      return undefined;
    default:
      return undefined;
  }
}

/** Computes a minimal ElementPatch to transform `from` into `to` (excluding identity/version fields). */
export function diffElementPatch(from: Element, to: Element): ElementPatch {
  const patch: ElementPatch = {};
  if (from.x !== to.x) patch.x = to.x;
  if (from.y !== to.y) patch.y = to.y;
  if (from.w !== to.w) patch.w = to.w;
  if (from.h !== to.h) patch.h = to.h;
  if (from.z !== to.z) patch.z = to.z;
  if (from.groupId !== to.groupId) patch.groupId = to.groupId ?? null;

  const fromData = from.data as Record<string, unknown>;
  const toData = to.data as Record<string, unknown>;
  const dataPatch: Record<string, unknown> = {};
  let hasData = false;

  for (const key of Object.keys(toData)) {
    const val = toData[key];
    if (val === undefined) continue;
    if (!deepEqual(fromData[key], val)) {
      dataPatch[key] = structuredClone(val);
      hasData = true;
    }
  }
  for (const key of Object.keys(fromData)) {
    if (fromData[key] === undefined || toData[key] !== undefined) continue;
    const fallback = defaultMissingDataField(key, to);
    if (fallback !== undefined && !deepEqual(fromData[key], fallback)) {
      dataPatch[key] = fallback;
      hasData = true;
    }
  }

  if (hasData) patch.data = dataPatch;
  return patch;
}

export function isPatchEmpty(patch: ElementPatch): boolean {
  return (
    patch.x === undefined &&
    patch.y === undefined &&
    patch.w === undefined &&
    patch.h === undefined &&
    patch.z === undefined &&
    patch.groupId === undefined &&
    (patch.data === undefined || Object.keys(patch.data).length === 0)
  );
}

function isStepNoop(step: HistoryStep): boolean {
  if (step.before === null && step.after === null) return true;
  if (step.before === null || step.after === null) return false;
  return isPatchEmpty(diffElementPatch(step.before, step.after));
}

export class HistoryManager {
  private past: HistoryEntry[] = [];
  private future: HistoryEntry[] = [];
  private aliases = new Map<Id, Id>();
  private coalesceOpen = false;
  private batchDepth = 0;
  private batchSteps: Map<Id, HistoryStep> = new Map();

dropElement(id: Id): void {
    const matches = (step: HistoryStep) => step.id === id || this.resolveId(step.id) === id;
    for (const [key, step] of [...this.batchSteps.entries()]) {
      if (matches(step)) this.batchSteps.delete(key);
    }
    const filterEntries = (entries: HistoryEntry[]) =>
      entries
        .map((entry) => ({
          ...entry,
          steps: entry.steps.filter((step) => !matches(step)),
        }))
        .filter((entry) => entry.steps.length > 0);
    const prevPastLen = this.past.length;
    this.past = filterEntries(this.past);
    this.future = filterEntries(this.future);
    if (this.past.length < prevPastLen) {
      this.coalesceOpen = false;
    }
  }

  clear(): void {
    this.past = [];
    this.future = [];
    this.aliases.clear();
    this.coalesceOpen = false;
    this.batchDepth = 0;
    this.batchSteps.clear();
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  resolveId(id: Id): Id {
    let current = id;
    const seen = new Set<Id>();
    while (this.aliases.has(current) && !seen.has(current)) {
      seen.add(current);
      current = this.aliases.get(current)!;
    }
    return current;
  }

  recordAlias(fromId: Id, toId: Id): void {
    if (fromId === toId) return;
    this.aliases.set(fromId, toId);
  }

  seal(): void {
    if (!this.coalesceOpen) return;
    this.coalesceOpen = false;
    const top = this.past[this.past.length - 1];
    if (top && top.steps.every(isStepNoop)) {
      this.past.pop();
    }
  }

  beginBatch(): void {
    if (this.batchDepth === 0) this.seal();
    this.batchDepth += 1;
  }

  endBatch(): void {
    if (this.batchDepth === 0) return;
    this.batchDepth -= 1;
    if (this.batchDepth > 0) return;
    const steps = [...this.batchSteps.values()].filter((step) => !isStepNoop(step));
    this.batchSteps.clear();
    if (steps.length > 0) this.pushEntry({ steps });
  }

  record(steps: readonly HistoryStep[], coalesceKey?: string): void {
    if (steps.length === 0) return;
    if (this.batchDepth > 0) {
      for (const step of steps) {
        const existing = this.batchSteps.get(step.id);
        if (!existing) {
          this.batchSteps.set(step.id, {
            id: step.id,
            before: step.before ? structuredClone(step.before) : null,
            after: step.after ? structuredClone(step.after) : null,
          });
        } else {
          existing.after = step.after ? structuredClone(step.after) : null;
        }
      }
      return;
    }

    if (coalesceKey !== undefined && this.coalesceOpen) {
      const top = this.past[this.past.length - 1];
      if (top && top.coalesceKey === coalesceKey && steps.length === 1 && top.steps.length === 1) {
        const incoming = steps[0]!;
        const target = top.steps[0]!;
        if (target.id === incoming.id) {
          target.after = incoming.after ? structuredClone(incoming.after) : null;
          this.future = [];
          return;
        }
      }
    }

    if (coalesceKey === undefined) {
      // If a non-live commit follows a live burst on the same element, fold it into that entry and seal.
      const first = steps[0];
      const top = this.past[this.past.length - 1];
      if (
        this.coalesceOpen &&
        steps.length === 1 &&
        first !== undefined &&
        top?.coalesceKey === `live:${first.id}` &&
        top.steps.length === 1 &&
        top.steps[0]?.id === first.id
      ) {
        top.steps[0].after = first.after ? structuredClone(first.after) : null;
        this.future = [];
        this.seal();
        return;
      }
      this.seal();
    } else {
      this.seal();
    }

    const clonedSteps = steps
      .map((step) => ({
        id: step.id,
        before: step.before ? structuredClone(step.before) : null,
        after: step.after ? structuredClone(step.after) : null,
      }))
      .filter((step) => coalesceKey !== undefined || !isStepNoop(step));

    if (clonedSteps.length === 0) return;
    this.pushEntry({ steps: clonedSteps, ...(coalesceKey ? { coalesceKey } : {}) });
    this.coalesceOpen = coalesceKey !== undefined;
  }

  private pushEntry(entry: HistoryEntry): void {
    this.past.push(entry);
    if (this.past.length > MAX_HISTORY_ENTRIES) {
      this.past.shift();
    }
    this.future = [];
  }

  popUndo(): HistoryEntry | null {
    this.seal();
    const entry = this.past.pop();
    if (!entry) return null;
    this.future.push(entry);
    return entry;
  }

  popRedo(): HistoryEntry | null {
    this.seal();
    const entry = this.future.pop();
    if (!entry) return null;
    this.past.push(entry);
    return entry;
  }
}
