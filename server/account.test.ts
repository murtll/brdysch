import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type * as DbModule from "./db/index";
import { createTestBucket, createTestSchema, dropTestBucket, type TestSchema } from "./db/testHelpers";

const ioBridge = vi.hoisted(() => ({
  notifyBoardRenamed: vi.fn(),
  notifyBoardBackground: vi.fn(),
  notifyElementsCreated: vi.fn(),
  notifyRoleChanged: vi.fn(async () => undefined),
  notifyAccessRevoked: vi.fn(async () => undefined),
}));
vi.mock("./realtime/io", () => ioBridge);

const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const idUsers = vi.hoisted(() => {
  const byToken = new Map<
    string,
    { id: string; email: string; name: string; avatarUrl: string | null; theme: "light" | "dark"; createdAt: number }
  >();
  const byId = new Map<
    string,
    { id: string; email: string; name: string; avatarUrl: string | null; theme: "light" | "dark"; createdAt: number }
  >();
  const avatars = new Map<string, Buffer>();
  return { byToken, byId, avatars };
});

vi.mock("./auth/idClient", () => ({
  resolveIdSession: async (cookieHeader: string | undefined) => {
    const match = cookieHeader ? /sid=([^;]+)/.exec(cookieHeader) : null;
    const token = match?.[1];
    if (!token) return null;
    const user = idUsers.byToken.get(token);
    return user ? { user } : null;
  },
  logoutIdSession: async (cookieHeader: string | undefined) => {
    const match = cookieHeader ? /sid=([^;]+)/.exec(cookieHeader) : null;
    if (match?.[1]) idUsers.byToken.delete(match[1]);
    return "sid=; Path=/; Max-Age=0";
  },
  fetchIdUser: async (userId: string) => idUsers.byId.get(userId) ?? null,
  fetchIdUsersBatch: async (ids: readonly string[]) => {
    const map = new Map();
    for (const id of ids) {
      const u = idUsers.byId.get(id);
      if (u) map.set(id, u);
    }
    return map;
  },
  lookupIdUserByEmail: async (email: string) => {
    const norm = email.trim().toLowerCase();
    for (const u of idUsers.byId.values()) {
      if (u.email.toLowerCase() === norm) return u;
    }
    return null;
  },
  updateIdTheme: async (userId: string, theme: "light" | "dark") => {
    const u = idUsers.byId.get(userId);
    if (!u) throw new Error("not found");
    u.theme = theme;
    return u;
  },
  openIdAvatar: async (userId: string) => {
    const buf = idUsers.avatars.get(userId);
    if (!buf) return null;
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: { "content-type": "image/png", "content-length": String(buf.length) },
    });
  },
}));

let app: FastifyInstance;
let schema: TestSchema;
let store: typeof DbModule;
let bucket: string;
let seq = 0;

function register(email: string, name: string): { cookie: string; id: string } {
  seq++;
  const id = `user-${seq}`;
  const token = `tok-${seq}`;
  const user = { id, email: email.toLowerCase(), name, avatarUrl: `/avatars/${id}?v=1`, theme: "light" as const, createdAt: Date.now() };
  idUsers.byToken.set(token, user);
  idUsers.byId.set(id, user);
  return { cookie: `sid=${token}`, id };
}

describe("account & preferences", () => {
  beforeAll(async () => {
    schema = await createTestSchema("acct");
    bucket = createTestBucket("acct");
    store = await import("./db/index");
    const { buildApp } = await import("./app");
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await store.closeDb();
    await dropTestBucket(bucket);
    await schema.cleanup();
  });

  it("persists per-user sidebar position and syncs theme to brdysch-id", async () => {
    const user = register("prefs@example.com", "Alex");

    const pos = await app.inject({
      method: "PATCH",
      url: "/api/account/sidebar-position",
      headers: { cookie: user.cookie },
      payload: { position: "right" },
    });
    expect(pos.statusCode).toBe(200);
    expect(pos.json().user.sidebarPosition).toBe("right");

    const dark = await app.inject({
      method: "PATCH",
      url: "/api/account/theme",
      headers: { cookie: user.cookie },
      payload: { theme: "dark" },
    });
    expect(dark.statusCode).toBe(200);
    expect(dark.json().user.theme).toBe("dark");
    expect(dark.json().user.sidebarPosition).toBe("right");
  });

  it("gates avatar proxy strictly to owner and board peers", async () => {
    const owner = register("avatar-owner@example.com", "Ava");
    const peer = register("avatar-peer@example.com", "Pete");
    const stranger = register("avatar-stranger@example.com", "Stan");
    idUsers.avatars.set(owner.id, PNG_1PX);

    const board = await app.inject({
      method: "POST",
      url: "/api/boards",
      headers: { cookie: owner.cookie },
      payload: { title: "Avatar board" },
    });
    const boardId = (board.json() as { board: { id: string } }).board.id;
    await app.inject({
      method: "POST",
      url: `/api/boards/${boardId}/members`,
      headers: { cookie: owner.cookie },
      payload: { email: "avatar-peer@example.com", role: "student" },
    });

    const own = await app.inject({ method: "GET", url: `/avatars/${owner.id}`, headers: { cookie: owner.cookie } });
    expect(own.statusCode).toBe(200);
    expect(own.rawPayload.equals(PNG_1PX)).toBe(true);

    const peerView = await app.inject({ method: "GET", url: `/avatars/${owner.id}`, headers: { cookie: peer.cookie } });
    expect(peerView.statusCode).toBe(200);

    const strangerView = await app.inject({ method: "GET", url: `/avatars/${owner.id}`, headers: { cookie: stranger.cookie } });
    expect(strangerView.statusCode).toBe(404);

    const anon = await app.inject({ method: "GET", url: `/avatars/${owner.id}` });
    expect(anon.statusCode).toBe(401);
  });

  it("deletes owned boards on internal user-deletion webhook while keeping joined boards", async () => {
    const owner = register("del-owner@example.com", "Owner");
    const member = register("del-member@example.com", "Member");

    const ownedBoard = await app.inject({
      method: "POST",
      url: "/api/boards",
      headers: { cookie: owner.cookie },
      payload: { title: "Owned" },
    });
    const ownedId = (ownedBoard.json() as { board: { id: string } }).board.id;
    await app.inject({
      method: "POST",
      url: `/api/boards/${ownedId}/members`,
      headers: { cookie: owner.cookie },
      payload: { email: "del-member@example.com", role: "student" },
    });

    const sharedBoard = await app.inject({
      method: "POST",
      url: "/api/boards",
      headers: { cookie: member.cookie },
      payload: { title: "Shared" },
    });
    const sharedId = (sharedBoard.json() as { board: { id: string } }).board.id;
    await app.inject({
      method: "POST",
      url: `/api/boards/${sharedId}/members`,
      headers: { cookie: member.cookie },
      payload: { email: "del-owner@example.com", role: "student" },
    });

    const del = await app.inject({ method: "DELETE", url: `/internal/users/${owner.id}` });
    expect(del.statusCode).toBe(204);

    const memberBoards = await app.inject({ method: "GET", url: "/api/boards", headers: { cookie: member.cookie } });
    expect(memberBoards.statusCode).toBe(200);
    const boards = memberBoards.json().boards as { id: string; memberCount: number }[];
    expect(boards.map((b) => b.id)).toEqual([sharedId]);
    expect(boards[0]?.memberCount).toBe(1);
  });
});
