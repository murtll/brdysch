import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createElement } from "../shared/elements";
import { createTableData } from "../shared/table";
import type { Board, Element } from "../shared/types";
import type * as DbModule from "./db/index";
import { createTestBucket, createTestSchema, dropTestBucket, type TestSchema } from "./db/testHelpers";

// The real bridge only forwards to socket.io, which app.inject never touches; spying on it is how the
// REST routes' broadcasts are asserted.
const ioBridge = vi.hoisted(() => ({
  notifyBoardRenamed: vi.fn<(boardId: string, title: string, rev: number) => void>(),
  notifyBoardBackground: vi.fn<(boardId: string, board: Board) => void>(),
  notifyElementsCreated: vi.fn<(boardId: string, elements: Element[], rev: number) => void>(),
  notifyElementUpdated: vi.fn<(boardId: string, element: Element, rev: number) => void>(),
  notifyRoleChanged: vi.fn<(boardId: string, userId: string, role: string) => Promise<void>>(),
  notifyAccessRevoked: vi.fn<(boardId: string, userId: string) => Promise<void>>(),
}));

vi.mock("./realtime/io", () => ioBridge);

const idMock = vi.hoisted(() => {
  const byToken = new Map<
    string,
    { id: string; email: string; name: string; avatarUrl: string | null; theme: "light" | "dark"; createdAt: number; renewNext?: boolean }
  >();
  const byId = new Map<
    string,
    { id: string; email: string; name: string; avatarUrl: string | null; theme: "light" | "dark"; createdAt: number; renewNext?: boolean }
  >();
  let seq = 0;
  return {
    byToken,
    byId,
    create(email: string, name: string) {
      seq++;
      const id = `u-app-${seq}`;
      const token = `tok-app-${seq}`;
      const user = { id, email: email.toLowerCase(), name, avatarUrl: null, theme: "light" as const, createdAt: Date.now() };
      byToken.set(token, user);
      byId.set(id, user);
      return { cookie: `sid=${token}`, id, token };
    },
  };
});

vi.mock("./auth/idClient", () => ({
  resolveIdSession: async (cookieHeader: string | undefined) => {
    const match = cookieHeader ? /sid=([^;]+)/.exec(cookieHeader) : null;
    const token = match?.[1];
    if (!token) return null;
    const user = idMock.byToken.get(token);
    if (!user) return null;
    if (user.renewNext) {
      user.renewNext = false;
      return { user, setCookie: `sid=${token}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax` };
    }
    return { user };
  },
  logoutIdSession: async (cookieHeader: string | undefined) => {
    const match = cookieHeader ? /sid=([^;]+)/.exec(cookieHeader) : null;
    if (match?.[1]) idMock.byToken.delete(match[1]);
    return "sid=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; SameSite=Lax";
  },
  fetchIdUser: async (userId: string) => idMock.byId.get(userId) ?? null,
  fetchIdUsersBatch: async (ids: readonly string[]) => {
    const map = new Map();
    for (const id of ids) {
      const u = idMock.byId.get(id);
      if (u) map.set(id, u);
    }
    return map;
  },
  lookupIdUserByEmail: async (email: string) => {
    const norm = email.trim().toLowerCase();
    for (const u of idMock.byId.values()) {
      if (u.email === norm) return u;
    }
    return null;
  },
  updateIdTheme: async (userId: string, theme: "light" | "dark") => {
    const u = idMock.byId.get(userId);
    if (!u) throw new Error("not found");
    u.theme = theme;
    return u;
  },
  openIdAvatar: async () => null,
}));

const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

let app: FastifyInstance;
let schema: TestSchema;
let store: typeof DbModule;
let bucket: string;

const state: { ownerCookie: string; ownerId: string; viewerCookie: string; viewerId: string; boardId: string } = {
  ownerCookie: "",
  ownerId: "",
  viewerCookie: "",
  viewerId: "",
  boardId: "",
};

async function register(email: string, name: string, _password: string): Promise<{ cookie: string; id: string }> {
  const created = idMock.create(email, name);
  return { cookie: created.cookie, id: created.id };
}

function multipartBody(
  boundary: string,
  fields: Record<string, string>,
  file: { filename: string; mime: string; bytes: Buffer },
): Buffer {
  const chunks: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.filename}"\r\nContent-Type: ${file.mime}\r\n\r\n`,
    ),
  );
  chunks.push(file.bytes);
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return Buffer.concat(chunks);
}

describe("server app", () => {
  beforeAll(async () => {
    schema = await createTestSchema("app");
    bucket = createTestBucket("app");
    process.env["COOKIE_SECURE"] = "false";
    process.env["SESSION_TTL_DAYS"] = "30";
    // Dynamic import on purpose: the pool reads DATABASE_URL when server/lib/config.ts is first evaluated.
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

  it("answers the health check", async () => {
    const response = await app.inject({ method: "GET", url: "/api/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
  });

  it("resolves the session from brdysch-id for /auth/me", async () => {
    const owner = await register("teacher@example.com", "Ms. Rivera", "teach1234");
    state.ownerCookie = owner.cookie;
    state.ownerId = owner.id;
    const cfg = await app.inject({ method: "GET", url: "/api/config" });
    expect(cfg.statusCode).toBe(200);
    expect(cfg.json()).toMatchObject({
      idUrl: expect.any(String),
      officeUrl: expect.any(String),
      cardsUrl: expect.any(String),
    });
  });

  it("guards /auth/me behind the session cookie", async () => {
    const anonymous = await app.inject({ method: "GET", url: "/api/auth/me" });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toMatchObject({ error: { code: "unauthenticated" } });

    const authenticated = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { cookie: state.ownerCookie },
    });
    expect(authenticated.statusCode).toBe(200);
    expect(authenticated.json()).toMatchObject({
      user: { email: "teacher@example.com" },
      idUrl: expect.any(String),
      officeUrl: expect.any(String),
      cardsUrl: expect.any(String),
    });
  });

  it("forwards Set-Cookie when brdysch-id renews a sliding session", async () => {
    const session = await register("slide-test@example.com", "Sliding Tester", "teach1234");
    const token = session.cookie.split("=")[1] ?? "";
    const fresh = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: session.cookie } });
    expect(fresh.statusCode).toBe(200);
    expect(fresh.headers["set-cookie"]).toBeUndefined();

    idMock.byToken.get(token)!.renewNext = true;
    const renewed = await app.inject({ method: "GET", url: "/api/boards", headers: { cookie: session.cookie } });
    expect(renewed.statusCode).toBe(200);
    const setCookie = String(renewed.headers["set-cookie"] ?? "");
    expect(setCookie).toContain(`sid=${token}`);
  });

  it("revokes the session and clears the cookie on logout, and is idempotent", async () => {
    const session = await register("logout-test@example.com", "Logout Tester", "teach1234");
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: session.cookie } });
    expect(me.statusCode).toBe(200);

    const loggedOut = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie: session.cookie },
    });
    expect(loggedOut.statusCode).toBe(204);
    const cleared = String(loggedOut.headers["set-cookie"]);
    expect(cleared).toContain("sid=");
    expect(cleared.toLowerCase()).toContain("expires=thu, 01 jan 1970");

    // The old session token no longer authenticates, even when replayed directly.
    const after = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: session.cookie } });
    expect(after.statusCode).toBe(401);
    expect(after.json()).toMatchObject({ error: { code: "unauthenticated" } });

    // Calling logout again without a valid session still succeeds and clears the cookie.
    const again = await app.inject({ method: "POST", url: "/api/auth/logout" });
    expect(again.statusCode).toBe(204);
    expect(String(again.headers["set-cookie"])).toContain("sid=");
  });

  it("creates a board and lists it for the owner", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/boards",
      headers: { cookie: state.ownerCookie },
      payload: { title: "Present Simple — Unit 3" },
    });
    expect(created.statusCode).toBe(201);
    const board = (created.json() as { board: { id: string; title: string; ownerId: string } }).board;
    expect(board.title).toBe("Present Simple — Unit 3");
    expect(board.ownerId).toBe(state.ownerId);
    state.boardId = board.id;

    const listed = await app.inject({ method: "GET", url: "/api/boards", headers: { cookie: state.ownerCookie } });
    expect(listed.statusCode).toBe(200);
    const boards = (listed.json() as { boards: { id: string; role: string; memberCount: number }[] }).boards;
    expect(boards).toHaveLength(1);
    expect(boards[0]).toMatchObject({ id: state.boardId, role: "teacher", memberCount: 1 });
  });

  it("lets the owner add an existing user as a member", async () => {
    const viewer = await register("viewer@example.com", "Alex Chen", "learn1234");
    state.viewerCookie = viewer.cookie;
    state.viewerId = viewer.id;

    const added = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/members`,
      headers: { cookie: state.ownerCookie },
      payload: { email: "viewer@example.com", role: "student" },
    });
    expect(added.statusCode).toBe(201);
    expect((added.json() as { member: { role: string; user: { id: string } } }).member).toMatchObject({
      role: "student",
      user: { id: state.viewerId },
    });

    const listed = await app.inject({
      method: "GET",
      url: `/api/boards/${state.boardId}/members`,
      headers: { cookie: state.ownerCookie },
    });
    expect(listed.statusCode).toBe(200);
    expect((listed.json() as { members: unknown[] }).members).toHaveLength(2);
  });

  it("returns 404 when adding an email with no account", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/members`,
      headers: { cookie: state.ownerCookie },
      payload: { email: "nobody@example.com", role: "student" },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: "not_found" } });
  });

  it("forbids a student from managing members", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/members`,
      headers: { cookie: state.viewerCookie },
      payload: { email: "teacher@example.com", role: "student" },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "forbidden" } });
  });

  it("refuses to remove the board owner", async () => {
    const response = await app.inject({
      method: "DELETE",
      url: `/api/boards/${state.boardId}/members/${state.ownerId}`,
      headers: { cookie: state.ownerCookie },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: "conflict" } });
  });

  it("renames the board for the owner only", async () => {
    const forbidden = await app.inject({
      method: "PATCH",
      url: `/api/boards/${state.boardId}`,
      headers: { cookie: state.viewerCookie },
      payload: { title: "Hijacked" },
    });
    expect(forbidden.statusCode).toBe(403);

    const renamed = await app.inject({
      method: "PATCH",
      url: `/api/boards/${state.boardId}`,
      headers: { cookie: state.ownerCookie },
      payload: { title: "Present Simple — Unit 3 (revised)" },
    });
    expect(renamed.statusCode).toBe(200);
    expect((renamed.json() as { board: { title: string } }).board.title).toBe("Present Simple — Unit 3 (revised)");
  });

  it("lets only the teacher set the board background and broadcasts it with a bumped rev", async () => {
    // A dedicated board so the shared fixture's rev stays untouched for the element-batch tests.
    const made = await app.inject({
      method: "POST",
      url: "/api/boards",
      headers: { cookie: state.ownerCookie },
      payload: { title: "Styled board" },
    });
    const boardId = (made.json() as { board: { id: string } }).board.id;
    await app.inject({
      method: "POST",
      url: `/api/boards/${boardId}/members`,
      headers: { cookie: state.ownerCookie },
      payload: { email: "viewer@example.com", role: "student" },
    });

    const forbidden = await app.inject({
      method: "PATCH",
      url: `/api/boards/${boardId}/background`,
      headers: { cookie: state.viewerCookie },
      payload: { pattern: "grid" },
    });
    expect(forbidden.statusCode).toBe(403);

    const invalid = await app.inject({
      method: "PATCH",
      url: `/api/boards/${boardId}/background`,
      headers: { cookie: state.ownerCookie },
      payload: { pattern: "confetti" },
    });
    expect(invalid.statusCode).toBe(400);

    const updated = await app.inject({
      method: "PATCH",
      url: `/api/boards/${boardId}/background`,
      headers: { cookie: state.ownerCookie },
      payload: { pattern: "dots", color: "#123456" },
    });
    expect(updated.statusCode).toBe(200);
    const board = (updated.json() as { board: { background: unknown; rev: number } }).board;
    expect(board.background).toEqual({ pattern: "dots", color: "#123456" });
    expect(board.rev).toBeGreaterThan(0);
    expect(ioBridge.notifyBoardBackground).toHaveBeenCalledWith(
      boardId,
      expect.objectContaining({ background: board.background }),
    );

    const snapshot = await app.inject({
      method: "GET",
      url: `/api/boards/${boardId}`,
      headers: { cookie: state.ownerCookie },
    });
    expect((snapshot.json() as { board: { background: unknown } }).board.background).toEqual({
      pattern: "dots",
      color: "#123456",
    });

    // Clearing returns the board to the theme default.
    const cleared = await app.inject({
      method: "PATCH",
      url: `/api/boards/${boardId}/background`,
      headers: { cookie: state.ownerCookie },
      payload: { pattern: "none" },
    });
    expect(cleared.statusCode).toBe(200);
    expect((cleared.json() as { board: { background?: unknown } }).board.background).toBeUndefined();
  });

  it("accepts an element batch from the teacher and a student, rejects a non-member", async () => {
    const element = {
      id: "element-1",
      boardId: state.boardId,
      kind: "sticky",
      x: 24,
      y: 16,
      w: 200,
      h: 200,
      z: 1,
      createdBy: state.ownerId,
      version: 1,
      rev: 0,
      deleted: false,
      createdAt: 1,
      updatedAt: 1,
      data: { text: "I play tennis every Saturday.", color: "yellow" },
    };

    const created = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/elements/batch`,
      headers: { cookie: state.ownerCookie },
      payload: { elements: [element] },
    });
    expect(created.statusCode).toBe(201);
    const body = created.json() as { rev: number; elements: { version: number; rev: number; createdBy: string }[] };
    expect(body.rev).toBe(1);
    expect(body.elements[0]).toMatchObject({ version: 1, rev: 1, createdBy: state.ownerId });

    const student = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/elements/batch`,
      headers: { cookie: state.viewerCookie },
      payload: { elements: [{ ...element, id: "element-2", z: 2 }] },
    });
    expect(student.statusCode).toBe(201);

    const stranger = await register("outsider@example.com", "Sam Lee", "learn1234");
    const forbidden = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/elements/batch`,
      headers: { cookie: stranger.cookie },
      payload: { elements: [{ ...element, id: "element-3", z: 3 }] },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json()).toMatchObject({ error: { code: "forbidden" } });
  });

  it("creates an invite link, previews it, and accepts it once", async () => {
    const created = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/invites`,
      headers: { cookie: state.ownerCookie },
      payload: { role: "student" },
    });
    expect(created.statusCode).toBe(201);
    const invite = created.json() as { invite: { id: string; role: string; maxUses: number }; token: string; url: string };
    expect(invite.invite).toMatchObject({ role: "student", maxUses: 50 });
    expect(invite.url).toContain(`/invite/${invite.token}`);

    const listed = await app.inject({
      method: "GET",
      url: `/api/boards/${state.boardId}/invites`,
      headers: { cookie: state.ownerCookie },
    });
    expect(listed.statusCode).toBe(200);
    const listedBody = listed.json() as { invites: { id: string; url?: string }[] };
    const listedInvite = listedBody.invites.find((entry) => entry.id === invite.invite.id);
    expect(listedInvite?.url).toContain(`/invite/${invite.token}`);

    const preview = await app.inject({ method: "GET", url: `/api/invites/${invite.token}` });
    expect(preview.statusCode).toBe(200);
    expect((preview.json() as { preview: { boardTitle: string; role: string; inviterName: string } }).preview).toMatchObject({
      boardTitle: "Present Simple — Unit 3 (revised)",
      role: "student",
      inviterName: "Ms. Rivera",
    });

    const third = await register("third@example.com", "Mia Park", "learn1234");

    const accepted = await app.inject({
      method: "POST",
      url: `/api/invites/${invite.token}/accept`,
      headers: { cookie: third.cookie },
    });
    expect(accepted.statusCode).toBe(200);
    expect((accepted.json() as { role: string }).role).toBe("student");

    const again = await app.inject({
      method: "POST",
      url: `/api/invites/${invite.token}/accept`,
      headers: { cookie: third.cookie },
    });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ error: { code: "already_member" } });
  });

  it("rejects an unsupported upload mime with 415", async () => {
    const boundary = "----brdyschExecutable";
    const response = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/uploads`,
      headers: {
        cookie: state.ownerCookie,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: multipartBody(
        boundary,
        { kind: "image" },
        { filename: "tool.exe", mime: "application/x-msdownload", bytes: Buffer.from("MZ") },
      ),
    });
    expect(response.statusCode).toBe(415);
    expect(response.json()).toMatchObject({ error: { code: "unsupported_media_type" } });
  });

  it("rejects an upload whose declared kind disagrees with the mime and leaves no blob behind", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/boards",
      headers: { cookie: state.ownerCookie },
      payload: { title: "Kind mismatch" },
    });
    const boardId = (created.json() as { board: { id: string } }).board.id;
    const boundary = "----brdyschKindMismatch";
    const response = await app.inject({
      method: "POST",
      url: `/api/boards/${boardId}/uploads`,
      headers: { cookie: state.ownerCookie, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: multipartBody(
        boundary,
        { kind: "audio" },
        { filename: "pixel.png", mime: "image/png", bytes: PNG_1PX },
      ),
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: "validation_error" } });

    const { ListObjectsV2Command } = await import("@aws-sdk/client-s3");
    const { s3Client, boardObjectPrefix } = await import("./lib/objectStore");
    const { config } = await import("./lib/config");
    const listed = await s3Client().send(
      new ListObjectsV2Command({ Bucket: config.s3.bucket, Prefix: boardObjectPrefix(boardId) }),
    );
    expect(listed.Contents ?? []).toHaveLength(0);
  });

  it("forbids uploads from non-members before reading the file", async () => {
    const outsider = await register("upload-outsider@example.com", "Sam Lee", "learn1234");
    const boundary = "----brdyschOutsider";
    const response = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/uploads`,
      headers: { cookie: outsider.cookie, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: multipartBody(
        boundary,
        { kind: "image" },
        { filename: "pixel.png", mime: "image/png", bytes: PNG_1PX },
      ),
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "forbidden" } });
  });

  it("stores a png upload and serves it with range support", async () => {
    const boundary = "----brdyschPng";
    const uploaded = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/uploads`,
      headers: {
        cookie: state.ownerCookie,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: multipartBody(
        boundary,
        { kind: "image" },
        { filename: "pixel.png", mime: "image/png", bytes: PNG_1PX },
      ),
    });
    expect(uploaded.statusCode).toBe(201);
    const upload = (uploaded.json() as { upload: { url: string; kind: string; size: number; mime: string } }).upload;
    expect(upload.kind).toBe("image");
    expect(upload.mime).toBe("image/png");
    expect(upload.size).toBe(PNG_1PX.length);
    expect(upload.url).toMatch(/^\/uploads\/[0-9a-f-]{36}\.png$/);

    const anonymous = await app.inject({ method: "GET", url: upload.url });
    expect(anonymous.statusCode).toBe(401);

    const served = await app.inject({ method: "GET", url: upload.url, headers: { cookie: state.ownerCookie } });
    expect(served.statusCode).toBe(200);
    expect(served.headers["accept-ranges"]).toBe("bytes");
    expect(served.headers["content-type"]).toBe("image/png");
    expect(served.headers["cache-control"]).toContain("immutable");
    expect(served.rawPayload.length).toBe(PNG_1PX.length);

    const ranged = await app.inject({
      method: "GET",
      url: upload.url,
      headers: { cookie: state.ownerCookie, range: "bytes=0-1" },
    });
    expect(ranged.statusCode).toBe(206);
    expect(ranged.headers["content-range"]).toBe(`bytes 0-1/${PNG_1PX.length}`);
    expect(ranged.rawPayload.length).toBe(2);

    const unsatisfiable = await app.inject({
      method: "GET",
      url: upload.url,
      headers: { cookie: state.ownerCookie, range: `bytes=${PNG_1PX.length + 10}-` },
    });
    expect(unsatisfiable.statusCode).toBe(416);
    expect(unsatisfiable.headers["content-range"]).toBe(`bytes */${PNG_1PX.length}`);

    const head = await app.inject({ method: "HEAD", url: upload.url, headers: { cookie: state.ownerCookie } });
    expect(head.statusCode).toBe(200);
    expect(head.headers["accept-ranges"]).toBe("bytes");
    expect(head.headers["content-length"]).toBe(String(PNG_1PX.length));
    expect(head.rawPayload.length).toBe(0);

    const stranger = await register("stranger@example.com", "Sam Reed", "learn1234");
    const denied = await app.inject({ method: "GET", url: upload.url, headers: { cookie: stranger.cookie } });
    expect(denied.statusCode).toBe(404);
    const deniedHead = await app.inject({ method: "HEAD", url: upload.url, headers: { cookie: stranger.cookie } });
    expect(deniedHead.statusCode).toBe(404);
    const anonymousHead = await app.inject({ method: "HEAD", url: upload.url });
    expect(anonymousHead.statusCode).toBe(401);
  });

  it("uploads a multi-chunk video via multipart endpoints, supports part retries, and serves it", async () => {
    const part1Initial = Buffer.alloc(5 * 1024 * 1024, 0x41);
    const part1Retry = Buffer.alloc(5 * 1024 * 1024, 0x42);
    const part2 = Buffer.from("video-tail-123");
    const totalSize = part1Retry.length + part2.length;

    const init = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/uploads/multipart`,
      headers: { cookie: state.ownerCookie },
      payload: {
        filename: "lesson.mp4",
        mime: "video/mp4",
        kind: "video",
        size: totalSize,
        durationMs: 125_000,
      },
    });
    expect(init.statusCode).toBe(201);
    const { sessionId, chunkBytes } = init.json() as { sessionId: string; chunkBytes: number };
    expect(chunkBytes).toBe(5 * 1024 * 1024);

    // Another user cannot upload parts into someone else's session.
    const other = await register("mp-other@example.com", "Other User", "learn1234");
    const forbiddenPart = await app.inject({
      method: "PUT",
      url: `/api/boards/${state.boardId}/uploads/multipart/${sessionId}/parts/1`,
      headers: { cookie: other.cookie, "content-type": "application/octet-stream" },
      payload: part1Initial,
    });
    expect(forbiddenPart.statusCode).toBe(403);

    const p1 = await app.inject({
      method: "PUT",
      url: `/api/boards/${state.boardId}/uploads/multipart/${sessionId}/parts/1`,
      headers: { cookie: state.ownerCookie, "content-type": "application/octet-stream" },
      payload: part1Initial,
    });
    expect(p1.statusCode).toBe(200);

    // Retry part 1 with updated bytes; the latest upload wins.
    const p1Retry = await app.inject({
      method: "PUT",
      url: `/api/boards/${state.boardId}/uploads/multipart/${sessionId}/parts/1`,
      headers: { cookie: state.ownerCookie, "content-type": "application/octet-stream" },
      payload: part1Retry,
    });
    expect(p1Retry.statusCode).toBe(200);

    const p2 = await app.inject({
      method: "PUT",
      url: `/api/boards/${state.boardId}/uploads/multipart/${sessionId}/parts/2`,
      headers: { cookie: state.ownerCookie, "content-type": "application/octet-stream" },
      payload: part2,
    });
    expect(p2.statusCode).toBe(200);

    const completed = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/uploads/multipart/${sessionId}/complete`,
      headers: { cookie: state.ownerCookie },
      payload: {},
    });
    expect(completed.statusCode).toBe(201);
    const upload = (completed.json() as { upload: { url: string; size: number; durationMs: number; kind: string } }).upload;
    expect(upload.kind).toBe("video");
    expect(upload.size).toBe(totalSize);
    expect(upload.durationMs).toBe(125_000);
    expect(upload.url).toMatch(/^\/uploads\/[0-9a-f-]{36}\.mp4$/);

    const tail = await app.inject({
      method: "GET",
      url: upload.url,
      headers: { cookie: state.ownerCookie, range: `bytes=${part1Retry.length}-${totalSize - 1}` },
    });
    expect(tail.statusCode).toBe(206);
    expect(tail.rawPayload.toString()).toBe("video-tail-123");

    // Re-completing a consumed session returns 404.
    const replay = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/uploads/multipart/${sessionId}/complete`,
      headers: { cookie: state.ownerCookie },
      payload: {},
    });
    expect(replay.statusCode).toBe(404);
  });

  it("rejects oversized multipart init and aborts cancelled multipart sessions", async () => {
    const tooBig = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/uploads/multipart`,
      headers: { cookie: state.ownerCookie },
      payload: { filename: "huge.mp4", mime: "video/mp4", kind: "video", size: 201 * 1024 * 1024 },
    });
    expect(tooBig.statusCode).toBe(413);

    const init = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/uploads/multipart`,
      headers: { cookie: state.ownerCookie },
      payload: { filename: "cancel.mp4", mime: "video/mp4", kind: "video", size: 1024 },
    });
    expect(init.statusCode).toBe(201);
    const { sessionId } = init.json() as { sessionId: string };

    const aborted = await app.inject({
      method: "DELETE",
      url: `/api/boards/${state.boardId}/uploads/multipart/${sessionId}`,
      headers: { cookie: state.ownerCookie },
    });
    expect(aborted.statusCode).toBe(204);

    const afterAbort = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/uploads/multipart/${sessionId}/complete`,
      headers: { cookie: state.ownerCookie },
      payload: {},
    });
    expect(afterAbort.statusCode).toBe(404);
  });

  it("accepts a shape with fill or stroke switched off and stores the flags", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/elements/batch`,
      headers: { cookie: state.ownerCookie },
      payload: {
        elements: [
          {
            id: "shape-no-fill",
            boardId: state.boardId,
            kind: "shape",
            x: 0,
            y: 0,
            w: 120,
            h: 120,
            z: 60,
            createdBy: state.ownerId,
            version: 1,
            rev: 0,
            deleted: false,
            createdAt: 1,
            updatedAt: 1,
            data: {
              shape: "rect",
              fill: "#ffffff",
              stroke: "#111827",
              strokeWidth: 2,
              fillEnabled: false,
              strokeEnabled: true,
            },
          },
        ],
      },
    });
    expect(response.statusCode).toBe(201);
    const element = (response.json() as { elements: { data: Record<string, unknown> }[] }).elements[0];
    expect(element?.data).toMatchObject({ fillEnabled: false, strokeEnabled: true });

    const bad = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/elements/batch`,
      headers: { cookie: state.ownerCookie },
      payload: {
        elements: [
          {
            id: "shape-bad-flag",
            boardId: state.boardId,
            kind: "shape",
            x: 0,
            y: 0,
            w: 120,
            h: 120,
            z: 61,
            createdBy: state.ownerId,
            version: 1,
            rev: 0,
            deleted: false,
            createdAt: 1,
            updatedAt: 1,
            data: { shape: "rect", fill: "#ffffff", stroke: "#111827", strokeWidth: 2, strokeEnabled: "yes" },
          },
        ],
      },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ error: { code: "validation_error" } });
  });

  it("rejects malformed widget data and hostile element ids on create", async () => {
    const geometry = { boardId: state.boardId, x: 0, y: 0, w: 420, h: 360, z: 40 };
    const cases = [
      {
        id: "bad-quiz-questions",
        kind: "quiz",
        data: { title: "Quiz", phase: "idle", currentIndex: 0, questions: null },
      },
      {
        id: "bad-matching-pairs",
        kind: "matching",
        data: { title: "Pairs", phase: "idle", round: 0, leftOrder: [], rightOrder: [], pairs: "x" },
      },
      {
        id: "bad-quiz-index",
        kind: "quiz",
        data: {
          title: "Quiz",
          phase: "idle",
          currentIndex: 0,
          questions: [{ id: "q1", prompt: "She ___ tea.", choices: ["drinks", "drink"], correctIndex: 5 }],
        },
      },
      { id: "has space", kind: "sticky", data: { text: "hi", color: "yellow" } },
      { id: "__proto__", kind: "sticky", data: { text: "hi", color: "yellow" } },
    ];

    for (const element of cases) {
      const response = await app.inject({
        method: "POST",
        url: `/api/boards/${state.boardId}/elements/batch`,
        headers: { cookie: state.ownerCookie },
        payload: { elements: [{ ...geometry, ...element, createdBy: state.ownerId, version: 1, rev: 0, deleted: false, createdAt: 1, updatedAt: 1 }] },
      });
      expect(response.statusCode, element.id).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "validation_error" } });
    }

    const listed = await app.inject({
      method: "GET",
      url: `/api/boards/${state.boardId}/elements`,
      headers: { cookie: state.ownerCookie },
    });
    const ids = (listed.json() as { elements: { id: string }[] }).elements.map((element) => element.id);
    for (const element of cases) expect(ids).not.toContain(element.id);
  });

  it("redacts locked fragments on the REST element list for students", async () => {
    const created = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/elements/batch`,
      headers: { cookie: state.ownerCookie },
      payload: {
        elements: [
          {
            id: "locked-sticky",
            boardId: state.boardId,
            kind: "sticky",
            x: 0,
            y: 0,
            w: 200,
            h: 200,
            z: 90,
            createdBy: state.ownerId,
            version: 1,
            rev: 0,
            deleted: false,
            createdAt: 1,
            updatedAt: 1,
            data: { text: "secret", color: "yellow", locked: true },
          },
        ],
      },
    });
    expect(created.statusCode).toBe(201);

    const asTeacher = await app.inject({
      method: "GET",
      url: `/api/boards/${state.boardId}/elements`,
      headers: { cookie: state.ownerCookie },
    });
    expect(
      (asTeacher.json() as { elements: { id: string; data: Record<string, unknown> }[] }).elements.find(
        (element) => element.id === "locked-sticky",
      )?.data,
    ).toEqual({ text: "secret", color: "yellow", locked: true });

    const asStudent = await app.inject({
      method: "GET",
      url: `/api/boards/${state.boardId}/elements`,
      headers: { cookie: state.viewerCookie },
    });
    expect(
      (asStudent.json() as { elements: { id: string; data: Record<string, unknown> }[] }).elements.find(
        (element) => element.id === "locked-sticky",
      )?.data,
    ).toEqual({ locked: true });
  });

  it("rejects a malformed widget response with 400 instead of 500", async () => {
    const created = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/elements/batch`,
      headers: { cookie: state.ownerCookie },
      payload: {
        elements: [
          {
            id: "quiz-for-responses",
            boardId: state.boardId,
            kind: "quiz",
            x: 0,
            y: 0,
            w: 420,
            h: 360,
            z: 60,
            createdBy: state.ownerId,
            version: 1,
            rev: 0,
            deleted: false,
            createdAt: 1,
            updatedAt: 1,
            data: {
              title: "Present simple",
              phase: "running",
              currentIndex: 0,
              questions: [{ id: "q1", prompt: "She ___ tea.", choices: ["drinks", "drink"], correctIndex: 0 }],
            },
          },
        ],
      },
    });
    expect(created.statusCode).toBe(201);
    const url = `/api/boards/${state.boardId}/widgets/quiz-for-responses/responses`;

    const malformed = await app.inject({
      method: "POST",
      url,
      headers: { cookie: state.viewerCookie },
      payload: { kind: "quiz", answers: null },
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toMatchObject({ error: { code: "validation_error" } });

    const outOfRange = await app.inject({
      method: "POST",
      url,
      headers: { cookie: state.viewerCookie },
      payload: { kind: "quiz", answers: [{ questionId: "q1", choiceIndex: 42 }] },
    });
    expect(outOfRange.statusCode).toBe(400);

    const scored = await app.inject({
      method: "POST",
      url,
      headers: { cookie: state.viewerCookie },
      payload: { kind: "quiz", answers: [{ questionId: "q1", choiceIndex: 0 }] },
    });
    expect(scored.statusCode).toBe(200);
    expect((scored.json() as { aggregate: { responded: number; avgScore: number } }).aggregate).toMatchObject({
      responded: 1,
      avgScore: 1,
    });
  });

  it("rejects malformed route payloads with validation_error via TypeBox schemas", async () => {
    const cases: { url: string; payload: unknown; cookie: string }[] = [
      { url: "/api/boards", payload: { title: "" }, cookie: state.ownerCookie },
      { url: "/api/boards", payload: {}, cookie: state.ownerCookie },
      { url: "/api/boards", payload: { title: 123 }, cookie: state.ownerCookie },
    ];
    for (const item of cases) {
      const response = await app.inject({
        method: "POST",
        url: item.url,
        ...(item.cookie === "" ? {} : { headers: { cookie: item.cookie } }),
        payload: item.payload as never,
      });
      expect(response.statusCode, `${item.url} ${JSON.stringify(item.payload)}`).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "validation_error" } });
    }

    const badInvite = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/invites`,
      headers: { cookie: state.ownerCookie },
      payload: { role: "owner" },
    });
    expect(badInvite.statusCode).toBe(400);
    expect(badInvite.json()).toMatchObject({ error: { code: "validation_error" } });

    const badMember = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/members`,
      headers: { cookie: state.ownerCookie },
      payload: { role: "student" },
    });
    expect(badMember.statusCode).toBe(400);
    expect(badMember.json()).toMatchObject({ error: { code: "validation_error" } });

    // A non-object JSON body for an optional-body route is still validated (null is the explicit "no body").
    const badDuplicate = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/duplicate`,
      headers: { cookie: state.ownerCookie },
      payload: { title: 5 },
    });
    expect(badDuplicate.statusCode).toBe(400);
    expect(badDuplicate.json()).toMatchObject({ error: { code: "validation_error" } });
  });

  it("reports an oversized JSON body as validation_error rather than upload_too_large", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/boards",
      headers: { cookie: state.ownerCookie },
      payload: { title: "x".repeat(17 * 1024 * 1024) },
    });

    expect(response.statusCode).toBe(413);
    expect(response.json()).toMatchObject({ error: { code: "validation_error" } });
  });

  it("accepts imported elements in one batch and preserves their data", async () => {
    ioBridge.notifyElementsCreated.mockClear();
    const base = {
      boardId: state.boardId,
      createdBy: state.ownerId,
      version: 1,
      rev: 0,
      deleted: false,
      createdAt: 1,
      updatedAt: 1,
    };
    const response = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/elements/batch`,
      headers: { cookie: state.ownerCookie },
      payload: {
        elements: [
          {
            ...base,
            id: "import-text",
            kind: "text",
            x: -320,
            y: -120,
            w: 300,
            h: 40,
            z: 80,
            data: { text: "She was upset", fontSize: 16, align: "center", color: "#b27d7d", marks: [{ start: 4, end: 7, bold: true }] },
          },
          {
            ...base,
            id: "import-shape",
            kind: "shape",
            x: 40,
            y: -120,
            w: 180,
            h: 96,
            z: 81,
            data: { shape: "diamond", fill: "#e3f2e8", stroke: "#6d9f89", strokeWidth: 2, fillEnabled: true, strokeEnabled: true, strokeDash: "dashed" },
          },
          {
            ...base,
            id: "import-arrow",
            kind: "arrow",
            x: 0,
            y: 100,
            w: 120,
            h: 80,
            z: 82,
            data: { points: [0, 0, 120, 80], stroke: "#111827", strokeWidth: 2, arrowhead: "end" },
          },
          {
            ...base,
            id: "import-sticky",
            kind: "sticky",
            x: 260,
            y: -120,
            w: 200,
            h: 200,
            z: 83,
            data: { text: "Hello there", color: "yellow", fill: "#fff79e", textColor: "#1a1a1a", marks: [{ start: 6, end: 11, bold: true }] },
          },
        ],
      },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json() as { rev: number; elements: Element[] };
    expect(body.elements.map((element) => element.id)).toEqual(["import-text", "import-shape", "import-arrow", "import-sticky"]);
    const text = body.elements.find((element) => element.id === "import-text");
    expect(text?.data).toMatchObject({ text: "She was upset", marks: [{ start: 4, end: 7, bold: true }] });
    const shape = body.elements.find((element) => element.id === "import-shape");
    expect(shape?.data).toMatchObject({ shape: "diamond", fillEnabled: true, strokeDash: "dashed" });
    expect(ioBridge.notifyElementsCreated).toHaveBeenCalledTimes(1);
  });

  it("validates imported shape radius, text nowrap/lineHeight and image crop", async () => {
    const base = {
      boardId: state.boardId,
      createdBy: state.ownerId,
      version: 1,
      rev: 0,
      deleted: false,
      createdAt: 1,
      updatedAt: 1,
      z: 90,
    };
    const post = (element: Record<string, unknown>) =>
      app.inject({
        method: "POST",
        url: `/api/boards/${state.boardId}/elements/batch`,
        headers: { cookie: state.ownerCookie },
        payload: { elements: [element] },
      });

    const valid = await post({
      ...base,
      id: "import-valid",
      kind: "shape",
      x: 0,
      y: 0,
      w: 100,
      h: 80,
      data: { shape: "rect", fill: "#ffffff", stroke: "#111827", strokeWidth: 2, radius: 12, strokeDash: "dashed", align: "center", vAlign: "bottom" },
    });
    expect(valid.statusCode).toBe(201);

    const badVAlign = await post({
      ...base,
      id: "import-bad-valign",
      kind: "sticky",
      x: 0,
      y: 0,
      w: 120,
      h: 120,
      data: { text: "hi", color: "yellow", vAlign: "baseline" },
    });
    expect(badVAlign.statusCode).toBe(400);
    expect(badVAlign.json()).toMatchObject({ error: { code: "validation_error" } });

    const badRadius = await post({
      ...base,
      id: "import-bad-radius",
      kind: "shape",
      x: 0,
      y: 0,
      w: 100,
      h: 80,
      data: { shape: "rect", fill: "#ffffff", stroke: "#111827", strokeWidth: 2, radius: -4 },
    });
    expect(badRadius.statusCode).toBe(400);
    expect(badRadius.json()).toMatchObject({ error: { code: "validation_error" } });

    const validPercentRadius = await post({
      ...base,
      id: "import-valid-pct-radius",
      kind: "shape",
      x: 0,
      y: 0,
      w: 100,
      h: 80,
      data: { shape: "rect", fill: "#ffffff", stroke: "#111827", strokeWidth: 2, radius: 50, radiusUnit: "percent" },
    });
    expect(validPercentRadius.statusCode).toBe(201);

    const badPercentRadius = await post({
      ...base,
      id: "import-bad-pct-radius",
      kind: "shape",
      x: 0,
      y: 0,
      w: 100,
      h: 80,
      data: { shape: "rect", fill: "#ffffff", stroke: "#111827", strokeWidth: 2, radius: 120, radiusUnit: "percent" },
    });
    expect(badPercentRadius.statusCode).toBe(400);

    const badCrop = await post({
      ...base,
      id: "import-bad-crop",
      kind: "image",
      x: 0,
      y: 0,
      w: 100,
      h: 80,
      data: { uploadId: "u1", url: "/uploads/u1.png", naturalW: 100, naturalH: 80, alt: "", crop: { x: 0.5, y: 0, width: 0.6, height: 1 } },
    });
    expect(badCrop.statusCode).toBe(400);

    const shapeCrop = await post({
      ...base,
      id: "import-shape-crop",
      kind: "image",
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      data: { uploadId: "u1", url: "/uploads/u1.png", naturalW: 100, naturalH: 80, alt: "", crop: { x: 0.1, y: 0, width: 0.8, height: 1, shape: "circle" } },
    });
    expect(shapeCrop.statusCode).toBe(201);

    const badCropShape = await post({
      ...base,
      id: "import-bad-crop-shape",
      kind: "image",
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      data: { uploadId: "u1", url: "/uploads/u1.png", naturalW: 100, naturalH: 80, alt: "", crop: { x: 0, y: 0, width: 1, height: 1, shape: "star" } },
    });
    expect(badCropShape.statusCode).toBe(400);

    const validText = await post({
      ...base,
      id: "import-nowrap",
      kind: "text",
      x: 0,
      y: 0,
      w: 300,
      h: 20,
      data: { text: "One line", fontSize: 12, align: "left", color: "#111827", nowrap: true, lineHeight: 1.6, fontFamily: "serif" },
    });
    expect(validText.statusCode).toBe(201);

    const badFont = await post({
      ...base,
      id: "import-bad-font",
      kind: "text",
      x: 0,
      y: 0,
      w: 300,
      h: 20,
      data: { text: "Bad font", fontSize: 12, align: "left", color: "#111827", fontFamily: "papyrus" },
    });
    expect(badFont.statusCode).toBe(400);

    const validStickyRich = await post({
      ...base,
      id: "sticky-rich-valid",
      kind: "sticky",
      x: 0,
      y: 0,
      w: 200,
      h: 200,
      data: {
        text: "Item 1\nItem 2",
        color: "yellow",
        fontSize: 22,
        lineHeight: 1.5,
        align: "center",
        lists: [
          { line: 0, type: "bullet" },
          { line: 1, type: "bullet" },
        ],
      },
    });
    expect(validStickyRich.statusCode).toBe(201);

    const badStickyList = await post({
      ...base,
      id: "sticky-bad-list",
      kind: "sticky",
      x: 0,
      y: 0,
      w: 200,
      h: 200,
      data: { text: "Item", color: "yellow", lists: [{ line: 0, type: "roman" }] },
    });
    expect(badStickyList.statusCode).toBe(400);

    const badStickySize = await post({
      ...base,
      id: "sticky-bad-size",
      kind: "sticky",
      x: 0,
      y: 0,
      w: 200,
      h: 200,
      data: { text: "Item", color: "yellow", fontSize: -5 },
    });
    expect(badStickySize.statusCode).toBe(400);

    const validShapeText = await post({
      ...base,
      id: "shape-text-valid",
      kind: "shape",
      x: 0,
      y: 0,
      w: 180,
      h: 120,
      data: {
        shape: "rect",
        fill: "#ffffff",
        stroke: "#111827",
        strokeWidth: 2,
        text: "Box label",
        textColor: "#111827",
        fontSize: 18,
        lineHeight: 1.4,
        align: "center",
        fontFamily: "sans",
        marks: [{ start: 0, end: 3, bold: true }],
        lists: [{ line: 0, type: "bullet" }],
      },
    });
    expect(validShapeText.statusCode).toBe(201);

    const badShapeText = await post({
      ...base,
      id: "shape-text-bad",
      kind: "shape",
      x: 0,
      y: 0,
      w: 180,
      h: 120,
      data: {
        shape: "rect",
        fill: "#ffffff",
        stroke: "#111827",
        strokeWidth: 2,
        text: 123,
      },
    });
    expect(badShapeText.statusCode).toBe(400);
  });

  it("tells connected peers about every element a batch create inserts", async () => {
    ioBridge.notifyElementsCreated.mockClear();
    const base = {
      boardId: state.boardId,
      kind: "sticky",
      x: 0,
      y: 0,
      w: 200,
      h: 200,
      createdBy: state.ownerId,
      version: 1,
      rev: 0,
      deleted: false,
      createdAt: 1,
      updatedAt: 1,
      data: { text: "pasted", color: "yellow" },
    };

    const response = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/elements/batch`,
      headers: { cookie: state.ownerCookie },
      payload: { elements: [{ ...base, id: "batch-a", z: 70 }, { ...base, id: "batch-b", z: 71 }] },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json() as { rev: number };
    expect(ioBridge.notifyElementsCreated).toHaveBeenCalledTimes(1);
    const [boardId, notified, rev] = ioBridge.notifyElementsCreated.mock.lastCall ?? [];
    expect(boardId).toBe(state.boardId);
    expect(rev).toBe(body.rev);
    expect(notified?.map((element) => element.id)).toEqual(["batch-a", "batch-b"]);
  });

  it("duplicates a board for a teacher with a Copy title and copied uploads/elements", async () => {
    const boundary = "----brdyschDup";
    const created = await app.inject({
      method: "POST",
      url: "/api/boards",
      headers: { cookie: state.ownerCookie },
      payload: { title: "Present Simple — Unit 9" },
    });
    const sourceId = (created.json() as { board: { id: string } }).board.id;
    const styled = await app.inject({
      method: "PATCH",
      url: `/api/boards/${sourceId}/background`,
      headers: { cookie: state.ownerCookie },
      payload: { pattern: "grid", color: "#eef2f6" },
    });
    expect(styled.statusCode).toBe(200);

    const uploaded = await app.inject({
      method: "POST",
      url: `/api/boards/${sourceId}/uploads`,
      headers: { cookie: state.ownerCookie, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: multipartBody(boundary, { kind: "image" }, { filename: "pic.png", mime: "image/png", bytes: PNG_1PX }),
    });
    expect(uploaded.statusCode).toBe(201);
    const upload = (uploaded.json() as { upload: { id: string; url: string } }).upload;
    const batch = await app.inject({
      method: "POST",
      url: `/api/boards/${sourceId}/elements/batch`,
      headers: { cookie: state.ownerCookie },
      payload: {
        elements: [
          {
            id: "dup-sticky",
            groupId: "grp-dup",
            boardId: sourceId,
            kind: "sticky",
            x: 10,
            y: 20,
            w: 200,
            h: 200,
            z: 1,
            createdBy: state.ownerId,
            version: 1,
            rev: 0,
            deleted: false,
            createdAt: 1,
            updatedAt: 1,
            data: { text: "Hello", color: "yellow" },
          },
          {
            id: "dup-image",
            groupId: "grp-dup",
            boardId: sourceId,
            kind: "image",
            x: 40,
            y: 60,
            w: 200,
            h: 200,
            z: 2,
            createdBy: state.ownerId,
            version: 1,
            rev: 0,
            deleted: false,
            createdAt: 1,
            updatedAt: 1,
            data: { uploadId: upload.id, url: upload.url, naturalW: 1, naturalH: 1, alt: "pic" },
          },
        ],
      },
    });
    expect(batch.statusCode).toBe(201);

    // Students cannot duplicate.
    const forbidden = await app.inject({
      method: "POST",
      url: `/api/boards/${sourceId}/duplicate`,
      headers: { cookie: state.viewerCookie },
    });
    expect(forbidden.statusCode).toBe(403);

    const suggested = await app.inject({
      method: "GET",
      url: `/api/boards/${sourceId}/copy-title`,
      headers: { cookie: state.ownerCookie },
    });
    expect(suggested.statusCode).toBe(200);
    expect((suggested.json() as { title: string }).title).toBe("Present Simple — Unit 9 Copy 1");
    const suggestedForbidden = await app.inject({
      method: "GET",
      url: `/api/boards/${sourceId}/copy-title`,
      headers: { cookie: state.viewerCookie },
    });
    expect(suggestedForbidden.statusCode).toBe(403);

    const first = await app.inject({
      method: "POST",
      url: `/api/boards/${sourceId}/duplicate`,
      headers: { cookie: state.ownerCookie },
    });
    expect(first.statusCode).toBe(201);
    const copy = (first.json() as { board: { id: string; title: string; background?: unknown } }).board;
    expect(copy.title).toBe("Present Simple — Unit 9 Copy 1");
    expect(copy.id).not.toBe(sourceId);
    expect(copy.background).toEqual({ pattern: "grid", color: "#eef2f6" });

    const second = await app.inject({
      method: "POST",
      url: `/api/boards/${sourceId}/duplicate`,
      headers: { cookie: state.ownerCookie },
    });
    expect((second.json() as { board: { title: string } }).board.title).toBe("Present Simple — Unit 9 Copy 2");

    // A caller-supplied title replaces the generated one; an empty title is rejected.
    const named = await app.inject({
      method: "POST",
      url: `/api/boards/${sourceId}/duplicate`,
      headers: { cookie: state.ownerCookie },
      payload: { title: "  My custom copy  " },
    });
    expect(named.statusCode).toBe(201);
    expect((named.json() as { board: { title: string } }).board.title).toBe("My custom copy");
    const empty = await app.inject({
      method: "POST",
      url: `/api/boards/${sourceId}/duplicate`,
      headers: { cookie: state.ownerCookie },
      payload: { title: "   " },
    });
    expect(empty.statusCode).toBe(400);

    const copiedList = await app.inject({
      method: "GET",
      url: `/api/boards/${copy.id}/elements`,
      headers: { cookie: state.ownerCookie },
    });
    expect(copiedList.statusCode).toBe(200);
    const copiedElements = (copiedList.json() as { elements: Element[] }).elements;
    expect(copiedElements).toHaveLength(2);
    expect(copiedElements.map((element) => element.id)).not.toContain("dup-sticky");
    // Groups are copied under a fresh id shared by the copied members.
    expect(copiedElements.every((element) => element.groupId !== undefined && element.groupId !== "grp-dup")).toBe(true);
    expect(new Set(copiedElements.map((element) => element.groupId)).size).toBe(1);
    const copiedImage = copiedElements.find((element) => element.kind === "image");
    const copiedUrl = (copiedImage?.data as { url: string }).url;
    expect(copiedUrl).not.toBe(upload.url);
    const copiedServed = await app.inject({ method: "GET", url: copiedUrl, headers: { cookie: state.ownerCookie } });
    expect(copiedServed.statusCode).toBe(200);
    // The copied board is visible in the list and has only its owner as a member.
    const list = await app.inject({ method: "GET", url: "/api/boards", headers: { cookie: state.ownerCookie } });
    expect((list.json() as { boards: { id: string }[] }).boards.some((board) => board.id === copy.id)).toBe(true);
    const detail = await app.inject({ method: "GET", url: `/api/boards/${copy.id}`, headers: { cookie: state.ownerCookie } });
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as { members: { userId: string }[] }).members).toHaveLength(1);
  });

  it("denies upload access once a member is removed from the board", async () => {
    const removable = await register("removable@example.com", "Mia Park", "learn1234");
    await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/members`,
      headers: { cookie: state.ownerCookie },
      payload: { email: "removable@example.com", role: "student" },
    });

    const boundary = "----brdyschRemoved";
    const uploaded = await app.inject({
      method: "POST",
      url: `/api/boards/${state.boardId}/uploads`,
      headers: { cookie: removable.cookie, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: multipartBody(
        boundary,
        { kind: "image" },
        { filename: "pixel.png", mime: "image/png", bytes: PNG_1PX },
      ),
    });
    expect(uploaded.statusCode).toBe(201);
    const url = (uploaded.json() as { upload: { url: string } }).upload.url;

    const before = await app.inject({ method: "GET", url, headers: { cookie: removable.cookie } });
    expect(before.statusCode).toBe(200);

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/boards/${state.boardId}/members/${removable.id}`,
      headers: { cookie: state.ownerCookie },
    });
    expect(removed.statusCode).toBe(204);

    const after = await app.inject({ method: "GET", url, headers: { cookie: removable.cookie } });
    expect(after.statusCode).toBe(404);
  });

  it("soft-deletes a board: hidden from lists and reads, rows and blobs kept", async () => {
    const boundary = "----brdyschDelete";
    const created = await app.inject({
      method: "POST",
      url: "/api/boards",
      headers: { cookie: state.ownerCookie },
      payload: { title: "Throwaway" },
    });
    const boardId = (created.json() as { board: { id: string } }).board.id;

    const uploaded = await app.inject({
      method: "POST",
      url: `/api/boards/${boardId}/uploads`,
      headers: { cookie: state.ownerCookie, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: multipartBody(
        boundary,
        { kind: "image" },
        { filename: "pixel.png", mime: "image/png", bytes: PNG_1PX },
      ),
    });
    expect(uploaded.statusCode).toBe(201);
    const url = (uploaded.json() as { upload: { url: string } }).upload.url;

    const listBefore = await app.inject({ method: "GET", url: "/api/boards", headers: { cookie: state.ownerCookie } });
    expect((listBefore.json() as { boards: { id: string }[] }).boards.some((board) => board.id === boardId)).toBe(true);

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/boards/${boardId}`,
      headers: { cookie: state.ownerCookie },
    });
    expect(deleted.statusCode).toBe(204);

    // Gone from the list, from direct reads and from upload authorization.
    const listAfter = await app.inject({ method: "GET", url: "/api/boards", headers: { cookie: state.ownerCookie } });
    expect((listAfter.json() as { boards: { id: string }[] }).boards.some((board) => board.id === boardId)).toBe(false);
    const gone = await app.inject({
      method: "GET",
      url: `/api/boards/${boardId}`,
      headers: { cookie: state.ownerCookie },
    });
    expect(gone.statusCode).toBe(404);
    const uploadGone = await app.inject({ method: "GET", url, headers: { cookie: state.ownerCookie } });
    expect(uploadGone.statusCode).toBe(404);

    // The row is marked deleted rather than removed, and the blob stays in storage.
    const { headObject, uploadObjectKey } = await import("./lib/objectStore");
    const filename = url.split("/").pop() ?? "";
    expect(await headObject(uploadObjectKey(boardId, filename))).not.toBeNull();
    const row = await store.query<{ deleted_at: string | number | null }>(
      "SELECT deleted_at FROM boards WHERE id = $1",
      [boardId],
    );
    expect(row[0]?.deleted_at).not.toBeNull();
    const deletedAgain = await app.inject({
      method: "DELETE",
      url: `/api/boards/${boardId}`,
      headers: { cookie: state.ownerCookie },
    });
    expect(deletedAgain.statusCode).toBe(404);
    // A deleted board also cannot be duplicated, invited into or edited.
    const duplicateGone = await app.inject({
      method: "POST",
      url: `/api/boards/${boardId}/duplicate`,
      headers: { cookie: state.ownerCookie },
    });
    expect(duplicateGone.statusCode).toBe(404);
    const inviteGone = await app.inject({
      method: "POST",
      url: `/api/boards/${boardId}/invites`,
      headers: { cookie: state.ownerCookie },
      payload: { role: "student" },
    });
    expect(inviteGone.statusCode).toBe(404);
    const renameGone = await app.inject({
      method: "PATCH",
      url: `/api/boards/${boardId}`,
      headers: { cookie: state.ownerCookie },
      payload: { title: "Zombie" },
    });
    expect(renameGone.statusCode).toBe(404);
  });

  it("proxies board notebook routes to brdysch-cards for teachers and students, and exposes internal user boards", async () => {
    const owner = idMock.create("vocab-owner@example.com", "Vocab Owner");
    const student = idMock.create("vocab-student@example.com", "Vocab Student");
    const boardRes = await app.inject({
      method: "POST",
      url: "/api/boards",
      headers: { cookie: owner.cookie },
      payload: { title: "Vocab Board" },
    });
    const boardId = boardRes.json().board.id as string;

    await app.inject({
      method: "POST",
      url: `/api/boards/${boardId}/members`,
      headers: { cookie: owner.cookie },
      payload: { email: "vocab-student@example.com", role: "student" },
    });

    const { config } = await import("./lib/config");
    const mutableCfg = config as { cardsServiceUrl: string };
    const prevCardsUrl = mutableCfg.cardsServiceUrl;
    mutableCfg.cardsServiceUrl = "http://cards.internal";

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/notebook?")) {
        return new Response(
          JSON.stringify({
            decks: [
              { id: "deck-1", kind: "board", ownerId: owner.id, title: "Vocabulary", language: "en-US", boardId, boardTitle: "Vocab Board", recipientMode: "all_students", canEdit: true, cardCount: 0, updatedAt: 1 },
            ],
            activeDeck: {
              deck: { id: "deck-1", kind: "board", ownerId: owner.id, title: "Vocabulary", language: "en-US", boardId, boardTitle: "Vocab Board", recipientMode: "all_students", canEdit: true, cardCount: 0, updatedAt: 1 },
              cards: [],
              recipients: [
                { userId: owner.id, name: "Vocab Owner", email: "vocab-owner@example.com", avatarUrl: null, boardRole: "teacher", source: "manual", included: false },
                { userId: student.id, name: "Vocab Student", email: "vocab-student@example.com", avatarUrl: null, boardRole: "student", source: "auto_student", included: true },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/cards")) {
        return new Response(
          JSON.stringify({
            card: { id: "c-1", deckId: "deck-1", front: "apple", back: "яблоко", example: "", createdBy: student.id, position: 0, createdAt: 1, updatedAt: 1 },
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(null, { status: 204 });
    });

    try {
      const studentNb = await app.inject({
        method: "GET",
        url: `/api/boards/${boardId}/notebook`,
        headers: { cookie: student.cookie },
      });
      expect(studentNb.statusCode).toBe(200);

      const studentAdd = await app.inject({
        method: "POST",
        url: `/api/boards/${boardId}/notebook/decks/deck-1/cards`,
        headers: { cookie: student.cookie },
        payload: { front: "apple", back: "яблоко" },
      });
      expect(studentAdd.statusCode).toBe(201);

      const userBoards = await app.inject({
        method: "GET",
        url: `/internal/users/${student.id}/boards`,
      });
      expect(userBoards.statusCode).toBe(200);
      expect(userBoards.json().boards.some((b: { boardId: string; role: string }) => b.boardId === boardId && b.role === "student")).toBe(true);
    } finally {
      fetchSpy.mockRestore();
      mutableCfg.cardsServiceUrl = prevCardsUrl;
    }
  });

  it("creates and validates table elements via batch endpoint", async () => {
    const teacher = idMock.create("table-teacher@example.com", "Table Teacher");
    const boardRes = await app.inject({
      method: "POST",
      url: "/api/boards",
      headers: { cookie: teacher.cookie },
      payload: { title: "Table Board" },
    });
    const boardId = boardRes.json().board.id as string;

    const validTable = createElement("table", {
      id: "table-1",
      boardId,
      createdBy: teacher.id,
      x: 40,
      y: 80,
      data: createTableData(3, 4) as unknown as Record<string, unknown>,
    });

    const createRes = await app.inject({
      method: "POST",
      url: `/api/boards/${boardId}/elements/batch`,
      headers: { cookie: teacher.cookie },
      payload: { elements: [validTable] },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json().elements[0];
    expect(created.kind).toBe("table");
    expect(created.data.rows).toBe(3);
    expect(created.data.cols).toBe(4);

    // Reject malformed table payload (mismatched cells vs rows)
    const badTable = createElement("table", {
      id: "table-bad",
      boardId,
      createdBy: teacher.id,
      x: 0,
      y: 0,
      data: { ...createTableData(2, 2), rows: 5 } as unknown as Record<string, unknown>,
    });
    const badRes = await app.inject({
      method: "POST",
      url: `/api/boards/${boardId}/elements/batch`,
      headers: { cookie: teacher.cookie },
      payload: { elements: [badTable] },
    });
    expect(badRes.statusCode).toBe(400);
    expect(badRes.json().error.code).toBe("validation_error");
  });
});
