import { createHash, randomBytes } from "node:crypto";
import { WHEEL_DURATION_MS } from "../shared/constants";
import type { Element } from "../shared/types";
import { hashPassword } from "../server/auth/password";
import { insertBoard } from "../server/db/boards";
import { insertElementRow } from "../server/db/elements";
import { applyMigrations, closeDb, query, withTransaction } from "../server/db/index";
import { insertInvite } from "../server/db/invites";
import { insertMember } from "../server/db/members";
import { insertUser } from "../server/db/users";
import { config } from "../server/lib/config";
import { boardObjectPrefix, deleteObjectsByPrefix } from "../server/lib/objectStore";

const TEACHER = { id: "seed-user-teacher", email: "teacher@example.com", password: "teach1234", name: "Ms. Rivera" };
const STUDENT = { id: "seed-user-student", email: "student@example.com", password: "learn1234", name: "Alex Chen" };
const STUDENT2 = { id: "seed-user-student2", email: "student2@example.com", password: "learn1234", name: "Mia Park" };

const BOARD_ID = "seed-board";
const INVITE_ID = "seed-invite";

// Fresh every run: the previous board (and its invites) is deleted first, so re-seeding stays idempotent.
const inviteToken = randomBytes(32).toString("base64url");

function meta(id: string, rev: number, z: number) {
  return {
    id,
    boardId: BOARD_ID,
    createdBy: TEACHER.id,
    version: 1,
    rev,
    deleted: false,
    createdAt: NOW,
    updatedAt: NOW,
    z,
  };
}

const NOW = Date.now();

const elements: Element[] = [
  {
    ...meta("seed-el-1", 1, 1),
    kind: "text",
    x: 0,
    y: -120,
    w: 640,
    h: 60,
    data: { text: "Present Simple — Unit 3", fontSize: 40, align: "left", color: "#111827" },
  },
  {
    ...meta("seed-el-2", 2, 2),
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    data: { text: "I play tennis every Saturday.", color: "yellow" },
  },
  {
    ...meta("seed-el-3", 3, 3),
    kind: "sticky",
    x: 216,
    y: 0,
    w: 200,
    h: 200,
    data: { text: "She does not work on Sundays.", color: "green" },
  },
  {
    ...meta("seed-el-4", 4, 4),
    kind: "sticky",
    x: 432,
    y: 0,
    w: 200,
    h: 200,
    data: { text: "Do you like coffee? Yes, I do.", color: "blue" },
  },
  {
    ...meta("seed-el-5", 5, 5),
    kind: "shape",
    x: 648,
    y: 0,
    w: 160,
    h: 160,
    data: { shape: "rect", fill: "#fde68a", stroke: "#111827", strokeWidth: 2 },
  },
  {
    ...meta("seed-el-6", 6, 6),
    kind: "arrow",
    x: 832,
    y: 0,
    w: 160,
    h: 64,
    data: { points: [0, 32, 160, 32], stroke: "#111827", strokeWidth: 2, arrowhead: "end" },
  },
  {
    ...meta("seed-el-7", 7, 7),
    kind: "quiz",
    x: 1008,
    y: 0,
    w: 420,
    h: 360,
    data: {
      title: "Present Simple quiz",
      phase: "running",
      currentIndex: 0,
      questions: [
        {
          id: "seed-q-1",
          prompt: "She ___ to school every day.",
          choices: ["go", "goes", "going"],
          correctIndex: 1,
        },
        {
          id: "seed-q-2",
          prompt: "They ___ not live here.",
          choices: ["do", "does", "are"],
          correctIndex: 0,
        },
        {
          id: "seed-q-3",
          prompt: "___ he play the guitar?",
          choices: ["Do", "Does", "Is"],
          correctIndex: 1,
        },
      ],
    },
  },
  {
    ...meta("seed-el-8", 8, 8),
    kind: "flashcards",
    x: 1440,
    y: 0,
    w: 320,
    h: 260,
    data: {
      title: "Everyday verbs",
      index: 0,
      flipped: false,
      order: [0, 1, 2, 3, 4],
      cards: [
        { id: "seed-card-1", front: "to go", back: "go / goes" },
        { id: "seed-card-2", front: "to have", back: "have / has" },
        { id: "seed-card-3", front: "to do", back: "do / does" },
        { id: "seed-card-4", front: "to watch", back: "watch / watches" },
        { id: "seed-card-5", front: "to study", back: "study / studies" },
      ],
    },
  },
  {
    ...meta("seed-el-9", 9, 9),
    kind: "wheel",
    x: 1776,
    y: 0,
    w: 380,
    h: 380,
    data: {
      title: "Who reads next?",
      segments: ["Alex", "Mia", "Sam", "Nora", "Leo", "Ivy"],
      spinId: "",
      spinAt: 0,
      durationMs: WHEEL_DURATION_MS,
      rotationDeg: 0,
      resultIndex: null,
    },
  },
  {
    ...meta("seed-el-10", 10, 10),
    kind: "matching",
    x: 2168,
    y: 0,
    w: 460,
    h: 380,
    data: {
      title: "Match the halves",
      round: 0,
      leftOrder: [0, 1, 2, 3, 4],
      rightOrder: [0, 1, 2, 3, 4],
      phase: "running",
      pairs: [
        { id: "seed-pair-1", left: "I play", right: "tennis every day." },
        { id: "seed-pair-2", left: "She goes", right: "to school by bus." },
        { id: "seed-pair-3", left: "They do not", right: "eat meat." },
        { id: "seed-pair-4", left: "Do you", right: "speak English?" },
        { id: "seed-pair-5", left: "He watches", right: "films at night." },
      ],
    },
  },
  {
    ...meta("seed-el-11", 11, 11),
    kind: "scramble",
    x: 2640,
    y: 0,
    w: 400,
    h: 300,
    data: {
      title: "Word scramble",
      index: 0,
      phase: "running",
      items: [
        { id: "seed-scr-1", mode: "scramble", prompt: "she school goes to", answer: "she goes to school" },
        { id: "seed-scr-2", mode: "scramble", prompt: "evening watches he TV", answer: "he watches TV" },
        { id: "seed-scr-3", mode: "scramble", prompt: "tea like not they do", answer: "they do not like tea" },
      ],
    },
  },
  {
    ...meta("seed-el-13", 11, 12),
    kind: "fill-gaps",
    x: 3056,
    y: 224,
    w: 460,
    h: 300,
    data: {
      title: "Fill the gaps",
      phase: "running",
      maxAttempts: 3,
      template: "She ___(goes) to school every day. They ___(do) not live here. ___ (Does) he play the guitar?",
    },
  },
  {
    ...meta("seed-el-12", 12, 13),
    kind: "timer",
    x: 3056,
    y: 0,
    w: 260,
    h: 160,
    data: { title: "Writing time", durationSec: 300, running: false, endsAt: null, remainingMs: 300_000 },
  },
] satisfies Element[];

await applyMigrations();
await withTransaction(async (client) => {
  await query("DELETE FROM uploads WHERE user_id = ANY($1::text[])", [[TEACHER.id, STUDENT.id, STUDENT2.id]], client);
  await query("DELETE FROM boards WHERE id = $1", [BOARD_ID], client);
  await query("DELETE FROM users WHERE email = ANY($1::text[])", [[TEACHER.email, STUDENT.email, STUDENT2.email]], client);
});
// Best-effort: drop the seed board's media from object storage; seeding still works without RustFS running.
await deleteObjectsByPrefix(boardObjectPrefix(BOARD_ID)).catch(() => undefined);

await withTransaction(async (client) => {
  for (const account of [TEACHER, STUDENT, STUDENT2]) {
    await insertUser(
      {
        id: account.id,
        email: account.email,
        name: account.name,
        passwordHash: hashPassword(account.password),
        createdAt: NOW,
        emailVerified: true,
      },
      client,
    );
  }
  await insertBoard({ id: BOARD_ID, title: "Present Simple — Unit 3", ownerId: TEACHER.id, createdAt: NOW }, client);
  await insertMember(BOARD_ID, TEACHER.id, "teacher", NOW, client);
  await insertMember(BOARD_ID, STUDENT.id, "student", NOW + 1, client);
  await insertMember(BOARD_ID, STUDENT2.id, "student", NOW + 2, client);
  await insertInvite(
    {
      id: INVITE_ID,
      boardId: BOARD_ID,
      role: "student",
      email: null,
      expiresAt: null,
      maxUses: 50,
      uses: 0,
      revoked: false,
      createdBy: TEACHER.id,
      createdAt: NOW,
    },
    createHash("sha256").update(inviteToken).digest("hex"),
    client,
  );
  for (const element of elements) await insertElementRow(element, client);
  await query("UPDATE boards SET rev = $1 WHERE id = $2", [elements.length, BOARD_ID], client);
});

console.log(`Seeded board "${BOARD_ID}" (Present Simple — Unit 3) with ${elements.length} elements.`);
console.log("");
console.log("Users:");
console.log(`  Ms. Rivera  ${TEACHER.email}  ${TEACHER.password}  (teacher)`);
console.log(`  Alex Chen   ${STUDENT.email}  ${STUDENT.password}  (student)`);
console.log(`  Mia Park    ${STUDENT2.email}  ${STUDENT2.password}  (student)`);
console.log("");
console.log("Invite link (student, 50 uses, never expires):");
console.log(`  http://localhost:${config.port}/invite/${inviteToken}`);
await closeDb();
