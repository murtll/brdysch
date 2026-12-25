// Per-connection awareness state (§14). One entry per socket, so two tabs of one user are two cursors.
// With REDIS_URL the directory is shared between replicas (one hash per board per node, refreshed by a
// heartbeat); cursor and selection stay local because they are relayed through the adapter.

import { randomBytes } from "node:crypto";
import { presenceColor } from "../../shared/constants";
import type { Id } from "../../shared/types";
import { config } from "../lib/config";
import { getSharedRedis, redisKey } from "../lib/redis";

export interface PresenceEntry {
  connectionId: string;
  userId: Id;
  boardId: Id;
  name: string;
  avatarUrl: string | null;
  color: string;
  x: number | null;
  y: number | null;
  elementIds: Id[];
  joinedAt: number;
}

export interface PresenceInput {
  connectionId: string;
  userId: Id;
  boardId: Id;
  name: string;
  avatarUrl?: string | null;
}

export interface PresenceStore {
  add(input: PresenceInput): Promise<PresenceEntry>;
  remove(connectionId: string): Promise<void>;
  get(connectionId: string): Promise<PresenceEntry | undefined>;
  updateCursor(connectionId: string, x: number, y: number): void;
  updateSelection(connectionId: string, elementIds: readonly Id[]): void;
  list(boardId?: Id): Promise<PresenceEntry[]>;
  forUserId(userId: Id, boardId?: Id): Promise<PresenceEntry[]>;
  clear(): Promise<void>;
}

function newEntry(input: PresenceInput): PresenceEntry {
  return {
    ...input,
    avatarUrl: input.avatarUrl ?? null,
    color: presenceColor(input.userId),
    x: null,
    y: null,
    elementIds: [],
    joinedAt: Date.now(),
  };
}

export class PresenceRegistry implements PresenceStore {
  private readonly byConnection = new Map<string, PresenceEntry>();

  async add(input: PresenceInput): Promise<PresenceEntry> {
    const entry = newEntry(input);
    this.byConnection.set(input.connectionId, entry);
    return entry;
  }

  async remove(connectionId: string): Promise<void> {
    this.byConnection.delete(connectionId);
  }

  async get(connectionId: string): Promise<PresenceEntry | undefined> {
    return this.byConnection.get(connectionId);
  }

  updateCursor(connectionId: string, x: number, y: number): void {
    const entry = this.byConnection.get(connectionId);
    if (!entry) return;
    entry.x = x;
    entry.y = y;
  }

  updateSelection(connectionId: string, elementIds: readonly Id[]): void {
    const entry = this.byConnection.get(connectionId);
    if (!entry) return;
    entry.elementIds = [...elementIds];
  }

  async list(boardId?: Id): Promise<PresenceEntry[]> {
    const entries = [...this.byConnection.values()].sort((a, b) => a.joinedAt - b.joinedAt);
    return boardId === undefined ? entries : entries.filter((entry) => entry.boardId === boardId);
  }

  async forUserId(userId: Id, boardId?: Id): Promise<PresenceEntry[]> {
    return (await this.list(boardId)).filter((entry) => entry.userId === userId);
  }

  async clear(): Promise<void> {
    this.byConnection.clear();
  }

  get size(): number {
    return this.byConnection.size;
  }
}

const PRESENCE_TTL_MS = 45_000;
const HEARTBEAT_MS = 15_000;

interface StoredEntry {
  connectionId: string;
  userId: Id;
  boardId: Id;
  name: string;
  avatarUrl: string | null;
  color: string;
  joinedAt: number;
}

export interface RedisPresenceOptions {
  nodeId?: string;
  ttlMs?: number;
  heartbeatMs?: number;
}

/**
 * Presence directory shared across replicas. Each node owns `presence:<boardId>:<nodeId>` (a hash of
 * its connections, expiring after the TTL and refreshed by a heartbeat), so a crashed node's entries
 * vanish on their own. Cursors and selections stay in memory: they are broadcast, never listed.
 */
export class RedisPresenceRegistry implements PresenceStore {
  private readonly local = new PresenceRegistry();
  private readonly boards = new Set<Id>();
  private readonly nodeId: string;
  private readonly ttlMs: number;
  private readonly heartbeatMs: number;
  private heartbeat: NodeJS.Timeout | null = null;

  constructor(options: RedisPresenceOptions = {}) {
    this.nodeId = options.nodeId ?? randomBytes(8).toString("hex");
    this.ttlMs = options.ttlMs ?? PRESENCE_TTL_MS;
    this.heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
  }

  private get redis() {
    return getSharedRedis();
  }

  private nodeKey(boardId: Id, nodeId: string = this.nodeId): string {
    return redisKey("presence", boardId, nodeId);
  }

  private nodesKey(boardId: Id): string {
    return redisKey("presence:nodes", boardId);
  }

  private ensureHeartbeat(): void {
    if (this.heartbeat !== null) return;
    this.heartbeat = setInterval(() => void this.refresh(), this.heartbeatMs);
    this.heartbeat.unref();
  }

  private async refresh(): Promise<void> {
    const redis = this.redis;
    if (redis === null || this.boards.size === 0) return;
    try {
      const pipeline = redis.pipeline();
      for (const boardId of this.boards) pipeline.pexpire(this.nodeKey(boardId), this.ttlMs);
      await pipeline.exec();
    } catch {
      // A Redis blip just lets the heartbeat retry; presence still works on this node.
    }
  }

  private async publish(boardId: Id, entry: PresenceEntry): Promise<void> {
    const redis = this.redis;
    if (redis === null) return;
    const stored: StoredEntry = {
      connectionId: entry.connectionId,
      userId: entry.userId,
      boardId: entry.boardId,
      name: entry.name,
      avatarUrl: entry.avatarUrl,
      color: entry.color,
      joinedAt: entry.joinedAt,
    };
    try {
      await redis
        .multi()
        .hset(this.nodeKey(boardId), entry.connectionId, JSON.stringify(stored))
        .sadd(this.nodesKey(boardId), this.nodeId)
        .pexpire(this.nodeKey(boardId), this.ttlMs)
        .exec();
    } catch {
      // Degrade to local-only presence when Redis is down.
    }
  }

  async add(input: PresenceInput): Promise<PresenceEntry> {
    const entry = await this.local.add(input);
    this.boards.add(input.boardId);
    this.ensureHeartbeat();
    await this.publish(input.boardId, entry);
    return entry;
  }

  async remove(connectionId: string): Promise<void> {
    const entry = await this.local.get(connectionId);
    await this.local.remove(connectionId);
    if (!entry) return;
    const boardId = entry.boardId;
    const redis = this.redis;
    const remaining = await this.local.list(boardId);
    if (remaining.length === 0) this.boards.delete(boardId);
    if (redis === null) return;
    try {
      if (remaining.length === 0) {
        await redis.multi().del(this.nodeKey(boardId)).srem(this.nodesKey(boardId), this.nodeId).exec();
      } else {
        await redis.hdel(this.nodeKey(boardId), connectionId);
      }
    } catch {
      // The heartbeat TTL will expire the entry.
    }
  }

  async get(connectionId: string): Promise<PresenceEntry | undefined> {
    return this.local.get(connectionId);
  }

  updateCursor(connectionId: string, x: number, y: number): void {
    this.local.updateCursor(connectionId, x, y);
  }

  updateSelection(connectionId: string, elementIds: readonly Id[]): void {
    this.local.updateSelection(connectionId, elementIds);
  }

  async list(boardId?: Id): Promise<PresenceEntry[]> {
    const localEntries = await this.local.list(boardId);
    if (boardId === undefined) return localEntries;
    const redis = this.redis;
    if (redis === null) return localEntries;
    try {
      const nodes = await redis.smembers(this.nodesKey(boardId));
      if (nodes.length === 0) return localEntries;
      const pipeline = redis.pipeline();
      for (const node of nodes) pipeline.hgetall(this.nodeKey(boardId, node));
      const results = await pipeline.exec();
      const merged = new Map<string, PresenceEntry>();
      for (const entry of localEntries) merged.set(entry.connectionId, entry);
      const dead: string[] = [];
      nodes.forEach((node, index) => {
        const [, raw] = results?.[index] ?? [null, null];
        const hash = (raw ?? {}) as Record<string, string>;
        if (Object.keys(hash).length === 0) {
          dead.push(node);
          return;
        }
        for (const value of Object.values(hash)) {
          const stored = parseStored(value);
          if (!stored || merged.has(stored.connectionId)) continue;
          merged.set(stored.connectionId, {
            ...stored,
            x: null,
            y: null,
            elementIds: [],
          });
        }
      });
      if (dead.length > 0) await redis.srem(this.nodesKey(boardId), ...dead).catch(() => undefined);
      return [...merged.values()].sort((a, b) => a.joinedAt - b.joinedAt);
    } catch {
      return localEntries;
    }
  }

  async forUserId(userId: Id, boardId?: Id): Promise<PresenceEntry[]> {
    return (await this.list(boardId)).filter((entry) => entry.userId === userId);
  }

  async clear(): Promise<void> {
    const redis = this.redis;
    const boards = [...this.boards];
    this.boards.clear();
    await this.local.clear();
    if (redis !== null && boards.length > 0) {
      try {
        const pipeline = redis.pipeline();
        for (const boardId of boards) {
          pipeline.del(this.nodeKey(boardId));
          pipeline.srem(this.nodesKey(boardId), this.nodeId);
        }
        await pipeline.exec();
      } catch {
        // Best effort; TTL cleans up.
      }
    }
  }

  /** Stops the heartbeat timer (tests and shutdown). */
  async close(): Promise<void> {
    if (this.heartbeat !== null) clearInterval(this.heartbeat);
    this.heartbeat = null;
    await this.clear();
  }

}

function parseStored(raw: string): StoredEntry | null {
  try {
    const parsed = JSON.parse(raw) as Partial<StoredEntry>;
    if (
      typeof parsed.connectionId !== "string" ||
      typeof parsed.userId !== "string" ||
      typeof parsed.boardId !== "string" ||
      typeof parsed.name !== "string" ||
      typeof parsed.color !== "string" ||
      typeof parsed.joinedAt !== "number"
    ) {
      return null;
    }
    return {
      connectionId: parsed.connectionId,
      userId: parsed.userId,
      boardId: parsed.boardId,
      name: parsed.name,
      avatarUrl: typeof parsed.avatarUrl === "string" ? parsed.avatarUrl : null,
      color: parsed.color,
      joinedAt: parsed.joinedAt,
    };
  } catch {
    return null;
  }
}

const presenceInstance: PresenceStore =
  config.redis.url === "" ? new PresenceRegistry() : new RedisPresenceRegistry();

export const presence: PresenceStore = presenceInstance;

/** Graceful shutdown: drops this node's entries right away instead of waiting for the TTL. */
export async function closePresence(): Promise<void> {
  if (presenceInstance instanceof RedisPresenceRegistry) await presenceInstance.close();
}
