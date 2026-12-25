// Two Socket.IO servers in one process wired through the real Redis adapter, driven by real
// socket.io-client connections. Runs only when REDIS_URL points at a reachable Redis.
import Fastify, { type FastifyInstance } from "fastify";
import { io as connectClient, type Socket as ClientSocket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestBucket, createTestSchema, dropTestBucket, type TestSchema } from "../db/testHelpers";
import type * as DbModule from "../db/index";
import { closeRedis } from "../lib/redis";

const REDIS_URL = process.env["REDIS_URL"]?.trim() ?? "";

// Auth/sessions live in the external brdysch-id service: the identity directory is mocked here.
const ID_USERS = new Map<
  string,
  { id: string; email: string; name: string; avatarUrl: string | null; theme: "light" | "dark"; createdAt: number }
>();
vi.mock("../auth/idClient", () => ({
  resolveIdSession: async (cookieHeader: string | undefined) => {
    const match = cookieHeader ? /sid=([^;]+)/.exec(cookieHeader) : null;
    const user = match?.[1] ? ID_USERS.get(match[1]) : undefined;
    return user ? { user } : null;
  },
  fetchIdUsersBatch: async (ids: readonly string[]) => {
    const map = new Map<string, (typeof ID_USERS) extends Map<string, infer V> ? V : never>();
    for (const entry of ID_USERS.values()) if (ids.includes(entry.id)) map.set(entry.id, entry);
    return map;
  },
  fetchIdUser: async () => null,
}));

function waitFor<T>(socket: ClientSocket, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), timeoutMs);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

function connect(port: number, cookie: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const socket = connectClient(`http://127.0.0.1:${port}`, {
      path: "/socket.io",
      transports: ["websocket"],
      extraHeaders: { cookie },
      reconnection: false,
      forceNew: true,
    });
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", (error) => reject(error));
  });
}

describe.skipIf(REDIS_URL === "")("two server replicas over Redis", () => {
  let schema: TestSchema;
  let bucket: string;
  let store: typeof DbModule;
  let appA: FastifyInstance;
  let appB: FastifyInstance;
  let realtimeA: import("./io").Realtime;
  let realtimeB: import("./io").Realtime;
  let portA = 0;
  let portB = 0;
  const boardId = "board-replicas";
  const teacherId = "user-rep-teacher";
  const studentId = "user-rep-student";
  let teacherCookie = "";
  let studentCookie = "";

  beforeAll(async () => {
    process.env["REDIS_URL"] = REDIS_URL;
    process.env["NODE_ENV"] = "test";
    schema = await createTestSchema("replicas");
    bucket = createTestBucket("replicas");
    // Dynamic imports after the env/schema setup: config and the DB pool read them at import time.
    store = await import("../db/index");
    await store.applyMigrations();
    const { createRealtime } = await import("./io");

    const now = Date.now();
    ID_USERS.set("tok-teacher", {
      id: teacherId,
      email: "rep-teacher@example.com",
      name: "Teacher",
      avatarUrl: null,
      theme: "light",
      createdAt: now,
    });
    ID_USERS.set("tok-student", {
      id: studentId,
      email: "rep-student@example.com",
      name: "Student",
      avatarUrl: null,
      theme: "light",
      createdAt: now,
    });
    teacherCookie = "sid=tok-teacher";
    studentCookie = "sid=tok-student";
    await store.query(
      "INSERT INTO boards (id, title, owner_id, rev, created_at, updated_at) VALUES ($1, $2, $3, 0, $4, $5)",
      [boardId, "Replicas", teacherId, now, now],
    );
    const insertMember = "INSERT INTO board_members (board_id, user_id, role, created_at) VALUES ($1, $2, $3, $4)";
    await store.query(insertMember, [boardId, teacherId, "teacher", now]);
    await store.query(insertMember, [boardId, studentId, "student", now]);

    appA = Fastify({ logger: false });
    appB = Fastify({ logger: false });
    await appA.listen({ port: 0, host: "127.0.0.1" });
    await appB.listen({ port: 0, host: "127.0.0.1" });
    const addressA = appA.server.address();
    const addressB = appB.server.address();
    portA = typeof addressA === "object" && addressA !== null ? addressA.port : 0;
    portB = typeof addressB === "object" && addressB !== null ? addressB.port : 0;
    realtimeA = createRealtime(appA);
    realtimeB = createRealtime(appB);
  });

  afterAll(async () => {
    await realtimeA?.close();
    await realtimeB?.close();
    await appA?.close();
    await appB?.close();
    // Disconnect handlers flush presence asynchronously; let them finish before the clients close.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await closeRedis();
    await store?.closeDb();
    if (bucket) await dropTestBucket(bucket);
    if (schema) await schema.cleanup();
  });

  it("fans an element broadcast out from one replica to a socket on the other", async () => {
    const teacher = await connect(portA, teacherCookie);
    const student = await connect(portB, studentCookie);
    try {
      const joinA = await teacher.emitWithAck("board.join", { boardId });
      expect(joinA).toMatchObject({ ok: true, role: "teacher" });
      const joinB = await student.emitWithAck("board.join", { boardId });
      expect(joinB).toMatchObject({ ok: true, role: "student" });

      const created = waitFor<{ element: { id: string }; rev: number }>(student, "element.created");
      const ack = (await teacher.emitWithAck("element.create", {
        element: {
          id: "el-replica-1",
          boardId,
          kind: "sticky",
          x: 0,
          y: 0,
          w: 200,
          h: 200,
          z: 1,
          data: { text: "hi", color: "yellow" },
          createdBy: teacherId,
          version: 1,
          rev: 0,
          deleted: false,
          createdAt: 1,
          updatedAt: 1,
        },
      })) as { ok: boolean; rev: number };
      expect(ack).toMatchObject({ ok: true });
      const received = await created;
      expect(received.element.id).toBe("el-replica-1");
      expect(received.rev).toBe(ack.rev);
    } finally {
      teacher.disconnect();
      student.disconnect();
    }
  });

  it("delivers a role change made on one replica to a socket on the other", async () => {
    const student = await connect(portB, studentCookie);
    try {
      const join = await student.emitWithAck("board.join", { boardId });
      expect(join).toMatchObject({ ok: true, role: "student" });

      const changed = waitFor<{ role: string }>(student, "board.role_changed");
      await realtimeA.notifyRoleChanged(boardId, studentId, "teacher");
      expect(await changed).toEqual({ role: "teacher" });

      // Restore the student role for the next test.
      const restored = waitFor<{ role: string }>(student, "board.role_changed");
      await realtimeB.notifyRoleChanged(boardId, studentId, "student");
      expect(await restored).toEqual({ role: "student" });
    } finally {
      student.disconnect();
    }
  });

  it("revokes access on a socket connected to another replica", async () => {
    const student = await connect(portB, studentCookie);
    try {
      const join = await student.emitWithAck("board.join", { boardId });
      expect(join).toMatchObject({ ok: true, role: "student" });

      const revoked = waitFor<Record<string, never>>(student, "board.access_revoked");
      const disconnected = waitFor<string>(student, "disconnect");
      await realtimeA.notifyAccessRevoked(boardId, studentId);
      expect(await revoked).toEqual({});
      expect(await disconnected).toBe("io server disconnect");
    } finally {
      student.disconnect();
    }
  });
});
