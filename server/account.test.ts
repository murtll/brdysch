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

const mailer = vi.hoisted(() => ({
  sendMail: vi.fn<(message: { to: string; subject: string; text: string }) => Promise<void>>(async () => undefined),
}));
vi.mock("./lib/mailer", () => mailer);

const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

let app: FastifyInstance;
let schema: TestSchema;
let store: typeof DbModule;
let bucket: string;

type InjectResponse = Awaited<ReturnType<FastifyInstance["inject"]>>;

function sidCookie(response: InjectResponse): string {
  const header = response.headers["set-cookie"];
  const values = Array.isArray(header) ? header : [header];
  const cookie = values.find((value) => typeof value === "string" && value.startsWith("sid="));
  if (typeof cookie !== "string") throw new Error("expected a sid cookie");
  return cookie.split(";")[0] ?? "";
}

function lastCodeFor(email: string): string {
  const message = [...mailer.sendMail.mock.calls].reverse().find(([sent]) => sent.to === email)?.[0];
  if (!message) throw new Error(`no mail sent to ${email}`);
  const match = /\b(\d{6})\b/.exec(message.text);
  if (!match?.[1]) throw new Error("mail has no code");
  return match[1];
}

async function register(email: string, name: string, password: string): Promise<{ cookie: string; id: string }> {
  const response = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email, name, password } });
  expect(response.statusCode).toBe(201);
  const verified = await app.inject({
    method: "POST",
    url: "/api/auth/verify-email",
    payload: { email, code: lastCodeFor(email) },
  });
  expect(verified.statusCode).toBe(200);
  const body = verified.json() as { user: { id: string } };
  return { cookie: sidCookie(verified), id: body.user.id };
}

function multipartBody(boundary: string, filename: string, mime: string, bytes: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`,
    ),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
}

async function uploadAvatar(
  cookie: string,
  bytes = PNG_1PX,
  file: { filename: string; mime: string } = { filename: "me.png", mime: "image/png" },
): Promise<InjectResponse> {
  const boundary = "----brdyschAvatar";
  return app.inject({
    method: "POST",
    url: "/api/account/avatar",
    headers: { cookie, "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: multipartBody(boundary, file.filename, file.mime, bytes),
  });
}

describe("account settings", () => {
  beforeAll(async () => {
    schema = await createTestSchema("account");
    bucket = createTestBucket("account");
    process.env["COOKIE_SECURE"] = "false";
    process.env["SESSION_TTL_DAYS"] = "30";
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

  it("updates the display name", async () => {
    const user = await register("name@example.com", "Old Name", "teach1234");
    const updated = await app.inject({
      method: "PATCH",
      url: "/api/account",
      headers: { cookie: user.cookie },
      payload: { name: "  New Name  " },
    });
    expect(updated.statusCode).toBe(200);
    expect((updated.json() as { user: { name: string } }).user.name).toBe("New Name");

    const blank = await app.inject({
      method: "PATCH",
      url: "/api/account",
      headers: { cookie: user.cookie },
      payload: { name: "   " },
    });
    expect(blank.statusCode).toBe(400);
  });

  it("stores the sidebar position on the user profile and returns it from /auth/me", async () => {
    const user = await register("sidebar@example.com", "Side", "teach1234");
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: user.cookie } });
    expect((me.json() as { user: { sidebarPosition: string } }).user.sidebarPosition).toBe("left");

    const updated = await app.inject({
      method: "PATCH",
      url: "/api/account/sidebar-position",
      headers: { cookie: user.cookie },
      payload: { position: "bottom" },
    });
    expect(updated.statusCode).toBe(200);
    expect((updated.json() as { user: { sidebarPosition: string } }).user.sidebarPosition).toBe("bottom");

    const again = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: user.cookie } });
    expect((again.json() as { user: { sidebarPosition: string } }).user.sidebarPosition).toBe("bottom");

    const invalid = await app.inject({
      method: "PATCH",
      url: "/api/account/sidebar-position",
      headers: { cookie: user.cookie },
      payload: { position: "diagonal" },
    });
    expect(invalid.statusCode).toBe(400);
    const anonymous = await app.inject({
      method: "PATCH",
      url: "/api/account/sidebar-position",
      payload: { position: "right" },
    });
    expect(anonymous.statusCode).toBe(401);
  });

  it("stores the colour theme on the user profile and returns it from /auth/me", async () => {
    const user = await register("theme@example.com", "Thea", "teach1234");
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: user.cookie } });
    expect((me.json() as { user: { theme: string } }).user.theme).toBe("light");

    const updated = await app.inject({
      method: "PATCH",
      url: "/api/account/theme",
      headers: { cookie: user.cookie },
      payload: { theme: "dark" },
    });
    expect(updated.statusCode).toBe(200);
    expect((updated.json() as { user: { theme: string } }).user.theme).toBe("dark");

    const again = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: user.cookie } });
    expect((again.json() as { user: { theme: string } }).user.theme).toBe("dark");

    const invalid = await app.inject({
      method: "PATCH",
      url: "/api/account/theme",
      headers: { cookie: user.cookie },
      payload: { theme: "neon" },
    });
    expect(invalid.statusCode).toBe(400);
    const anonymous = await app.inject({ method: "PATCH", url: "/api/account/theme", payload: { theme: "dark" } });
    expect(anonymous.statusCode).toBe(401);
  });

  it("stores an avatar, serves it only to the owner and board peers, and removes the old blob on replace", async () => {
    const owner = await register("avatar-owner@example.com", "Ava", "teach1234");
    const peer = await register("avatar-peer@example.com", "Pete", "teach1234");
    const stranger = await register("avatar-stranger@example.com", "Stan", "teach1234");

    const board = await app.inject({
      method: "POST",
      url: "/api/boards",
      headers: { cookie: owner.cookie },
      payload: { title: "Avatar board" },
    });
    const boardId = (board.json() as { board: { id: string } }).board.id;
    const added = await app.inject({
      method: "POST",
      url: `/api/boards/${boardId}/members`,
      headers: { cookie: owner.cookie },
      payload: { email: "avatar-peer@example.com", role: "student" },
    });
    expect(added.statusCode).toBe(201);

    const uploaded = await uploadAvatar(owner.cookie);
    expect(uploaded.statusCode).toBe(200);
    const avatarUrl = (uploaded.json() as { user: { avatarUrl: string | null } }).user.avatarUrl;
    expect(avatarUrl).toMatch(new RegExp(`^/avatars/${owner.id}\\?v=\\d+$`));

    const own = await app.inject({ method: "GET", url: avatarUrl ?? "", headers: { cookie: owner.cookie } });
    expect(own.statusCode).toBe(200);
    expect(own.rawPayload.equals(PNG_1PX)).toBe(true);
    expect(own.headers["content-type"]).toBe("image/png");

    const peerView = await app.inject({ method: "GET", url: avatarUrl ?? "", headers: { cookie: peer.cookie } });
    expect(peerView.statusCode).toBe(200);

    const strangerView = await app.inject({ method: "GET", url: avatarUrl ?? "", headers: { cookie: stranger.cookie } });
    expect(strangerView.statusCode).toBe(404);
    const anonymous = await app.inject({ method: "GET", url: avatarUrl ?? "" });
    expect(anonymous.statusCode).toBe(401);

    // Replacing the avatar changes the versioned URL and leaves a single blob under the user's prefix.
    const replaced = await uploadAvatar(owner.cookie);
    expect(replaced.statusCode).toBe(200);
    const nextUrl = (replaced.json() as { user: { avatarUrl: string } }).user.avatarUrl;
    expect(nextUrl).not.toBe(avatarUrl);
    const fresh = await app.inject({ method: "GET", url: nextUrl, headers: { cookie: owner.cookie } });
    expect(fresh.statusCode).toBe(200);
    // The superseded blob is deleted, so only the current one remains under the user's prefix.
    const { avatarObjectPrefix, headObject } = await import("./lib/objectStore");
    const remaining = await store.query<{ avatar_key: string }>("SELECT avatar_key FROM users WHERE id = $1", [
      owner.id,
    ]);
    expect(remaining).toHaveLength(1);
    const currentKey = remaining[0]?.avatar_key ?? "";
    expect(currentKey.startsWith(avatarObjectPrefix(owner.id))).toBe(true);
    expect(await headObject(currentKey)).not.toBeNull();

    const removed = await app.inject({ method: "DELETE", url: "/api/account/avatar", headers: { cookie: owner.cookie } });
    expect(removed.statusCode).toBe(200);
    expect((removed.json() as { user: { avatarUrl: string | null } }).user.avatarUrl).toBeNull();
    const gone = await app.inject({ method: "GET", url: nextUrl, headers: { cookie: owner.cookie } });
    expect(gone.statusCode).toBe(404);
  });

  it("rejects a non-image avatar without changing the stored avatar", async () => {
    const user = await register("avatar-bad@example.com", "Bad", "teach1234");
    const unsupported = await uploadAvatar(user.cookie, Buffer.from("not an image"), {
      filename: "notes.txt",
      mime: "text/plain",
    });
    expect(unsupported.statusCode).toBe(415);

    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: user.cookie } });
    expect((me.json() as { user: { avatarUrl: string | null } }).user.avatarUrl).toBeNull();
  });

  it("rejects an oversized avatar without changing the stored avatar", async () => {
    const user = await register("avatar-big@example.com", "Big", "teach1234");
    const oversized = await uploadAvatar(user.cookie, Buffer.alloc(5 * 1024 * 1024 + 1, 1));
    expect(oversized.statusCode).toBe(413);

    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: user.cookie } });
    expect((me.json() as { user: { avatarUrl: string | null } }).user.avatarUrl).toBeNull();
  }, 20000);

  it("changes the email only after the code sent to the new address is confirmed", async () => {
    const user = await register("email-old@example.com", "Mailer", "teach1234");
    mailer.sendMail.mockClear();

    const requested = await app.inject({
      method: "POST",
      url: "/api/account/email",
      headers: { cookie: user.cookie },
      payload: { email: "Email-New@Example.com" },
    });
    expect(requested.statusCode).toBe(202);
    expect((requested.json() as { email: string }).email).toBe("email-new@example.com");
    expect(mailer.sendMail).toHaveBeenCalledTimes(1);
    expect(mailer.sendMail.mock.calls[0]?.[0].to).toBe("email-new@example.com");

    // The address is not switched until the code is confirmed.
    const stillOld = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: user.cookie } });
    expect((stillOld.json() as { user: { email: string } }).user.email).toBe("email-old@example.com");

    const code = lastCodeFor("email-new@example.com");
    const wrong = await app.inject({
      method: "POST",
      url: "/api/account/email/confirm",
      headers: { cookie: user.cookie },
      payload: { code: code === "000000" ? "111111" : "000000" },
    });
    expect(wrong.statusCode).toBe(400);

    const confirmed = await app.inject({
      method: "POST",
      url: "/api/account/email/confirm",
      headers: { cookie: user.cookie },
      payload: { code },
    });
    expect(confirmed.statusCode).toBe(200);
    expect((confirmed.json() as { user: { email: string } }).user.email).toBe("email-new@example.com");

    const oldLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "email-old@example.com", password: "teach1234" },
    });
    expect(oldLogin.statusCode).toBe(401);
    const newLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "email-new@example.com", password: "teach1234" },
    });
    expect(newLogin.statusCode).toBe(200);
  });

  it("refuses to change the email to one that already belongs to another account", async () => {
    await register("taken@example.com", "Owner", "teach1234");
    const user = await register("mover@example.com", "Mover", "teach1234");
    const response = await app.inject({
      method: "POST",
      url: "/api/account/email",
      headers: { cookie: user.cookie },
      payload: { email: "taken@example.com" },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: "email_taken" } });
  });

  it("changes the password, signs out other sessions and keeps the current one", async () => {
    const user = await register("pw@example.com", "Pw", "teach1234");
    const second = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "pw@example.com", password: "teach1234" },
    });
    const otherCookie = sidCookie(second);

    const wrong = await app.inject({
      method: "POST",
      url: "/api/account/password",
      headers: { cookie: user.cookie },
      payload: { currentPassword: "nope-nope", newPassword: "brandnew1234" },
    });
    expect(wrong.statusCode).toBe(401);

    const short = await app.inject({
      method: "POST",
      url: "/api/account/password",
      headers: { cookie: user.cookie },
      payload: { currentPassword: "teach1234", newPassword: "short" },
    });
    expect(short.statusCode).toBe(400);

    const changed = await app.inject({
      method: "POST",
      url: "/api/account/password",
      headers: { cookie: user.cookie },
      payload: { currentPassword: "teach1234", newPassword: "brandnew1234" },
    });
    expect(changed.statusCode).toBe(204);

    const currentStill = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: user.cookie } });
    expect(currentStill.statusCode).toBe(200);
    const otherGone = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: otherCookie } });
    expect(otherGone.statusCode).toBe(401);

    const oldPassword = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "pw@example.com", password: "teach1234" },
    });
    expect(oldPassword.statusCode).toBe(401);
    const newPassword = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "pw@example.com", password: "brandnew1234" },
    });
    expect(newPassword.statusCode).toBe(200);
  });

  it("deletes the account, its owned boards and session but keeps boards it merely joined", async () => {
    const owner = await register("del-owner@example.com", "Owner", "teach1234");
    const member = await register("del-member@example.com", "Member", "teach1234");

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

    const deleted = await app.inject({ method: "DELETE", url: "/api/account", headers: { cookie: owner.cookie } });
    expect(deleted.statusCode).toBe(204);

    const session = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: owner.cookie } });
    expect(session.statusCode).toBe(401);

    const memberBoards = await app.inject({ method: "GET", url: "/api/boards", headers: { cookie: member.cookie } });
    expect(memberBoards.statusCode).toBe(200);
    const ids = (memberBoards.json() as { boards: { id: string; memberCount: number }[] }).boards.map((b) => b.id);
    expect(ids).toEqual([sharedId]);
    expect((memberBoards.json() as { boards: { memberCount: number }[] }).boards[0]?.memberCount).toBe(1);
  });
});
