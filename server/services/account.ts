// Account settings: profile edits, avatar, email change, password change and deletion.

import type { Readable } from "node:stream";
import { sql } from "kysely";
import type { SidebarPosition, Theme, UserPublic } from "../../shared/types";
import { MIN_PASSWORD_LENGTH, hashPassword, verifyPassword } from "../auth/password";
import {
  generateVerificationCode,
  hashVerificationCode,
  isVerificationCode,
  VERIFICATION_CODE_TTL_MS,
  VERIFICATION_MAX_ATTEMPTS,
  VERIFICATION_RESEND_COOLDOWN_MS,
  verificationCodesMatch,
  emailChangeEmail,
} from "../auth/verification";
import {
  deleteEmailChange,
  findEmailChange,
  incrementEmailChangeAttempts,
  upsertEmailChange,
} from "../db/emailChangeCodes";
import { withTransaction } from "../db/index";
import { deleteVerificationCode } from "../db/verificationCodes";
import { deleteOtherSessions, deleteUserSessions } from "../db/sessions";
import {
  deleteUser,
  findAvatarKey as findAvatarRecord,
  findCredentialById,
  findUserByEmail,
  findUserById,
  reassignUserContent,
  setUserAvatar,
  updateUserEmail,
  updateUserName,
  updateUserPasswordHash,
  updateUserSidebarPosition,
  updateUserTheme,
} from "../db/users";
import { ApiError, fail, type Fail } from "../lib/errors";
import { newId } from "../lib/ids";
import { sendMail } from "../lib/mailer";
import {
  avatarObjectKey,
  avatarObjectPrefix,
  deleteObject,
  deleteObjectsByPrefix,
  putObjectStream,
  UploadTooLargeError,
} from "../lib/objectStore";
import { prepareUpload } from "../lib/uploadStore";

export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

export function cleanName(value: string): string {
  const name = value.trim();
  if (name.length < 1 || name.length > 60) {
    throw new ApiError("validation_error", "Name must be 1 to 60 characters");
  }
  return name;
}

export async function updateName(userId: string, nextName: string): Promise<UserPublic | null> {
  return updateUserName(userId, cleanName(nextName));
}

export async function updateSidebarPosition(
  userId: string,
  position: SidebarPosition,
): Promise<UserPublic | null> {
  return updateUserSidebarPosition(userId, position);
}

export async function updateTheme(userId: string, theme: Theme): Promise<UserPublic | null> {
  return updateUserTheme(userId, theme);
}

/**
 * Streams a new avatar (image mimes only, 5 MB cap) to object storage and swaps the user's pointer.
 * The previous avatar is removed only after the new one is recorded.
 */
export async function setAvatar(
  userId: string,
  file: { filename: string; mime: string; stream: Readable },
): Promise<{ ok: true; user: UserPublic } | Fail> {
  let prepared;
  try {
    prepared = prepareUpload({ mime: file.mime, filename: file.filename, kind: "image" });
  } catch (error) {
    if (error instanceof ApiError) return fail(error.code);
    throw error;
  }
  const id = newId();
  const key = avatarObjectKey(userId, id, prepared.filename.split(".").pop() ?? "png");
  try {
    await putObjectStream({ key, body: file.stream, mime: prepared.mime, maxBytes: MAX_AVATAR_BYTES });
  } catch (error) {
    if (error instanceof UploadTooLargeError) return fail("upload_too_large");
    throw error;
  }
  try {
    const previous = (await findAvatarRecord(userId))?.key ?? null;
    const user = await setUserAvatar(userId, key, Date.now());
    if (previous !== null && previous !== key) await deleteObject(previous).catch(() => undefined);
    if (!user) return fail("not_found");
    return { ok: true, user };
  } catch (error) {
    await deleteObject(key).catch(() => undefined);
    throw error;
  }
}

export async function removeAvatar(userId: string): Promise<UserPublic | null> {
  const previous = await findAvatarRecord(userId);
  const user = await setUserAvatar(userId, null, Date.now());
  if (previous !== null) await deleteObject(previous.key).catch(() => undefined);
  return user;
}

/** Profile image bytes for a user id; access is decided by the caller (board membership). */
export async function avatarKeyFor(userId: string): Promise<string | null> {
  return (await findAvatarRecord(userId))?.key ?? null;
}

// ---------- Email change ----------

export async function requestEmailChange(
  userId: string,
  rawEmail: string,
  options: { requireCooldown: boolean },
): Promise<{ ok: true; email: string } | Fail> {
  const email = rawEmail.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("validation_error");
  const current = await findUserById(userId);
  if (!current) return fail("not_found");
  if (current.email === email) return fail("validation_error");
  const taken = await findUserByEmail(email);
  if (taken && taken.id !== userId) return fail("email_taken");

  const now = Date.now();
  const previous = await findEmailChange(userId);
  if (options.requireCooldown && previous !== null && now - previous.sentAt < VERIFICATION_RESEND_COOLDOWN_MS) {
    return fail("too_many_attempts");
  }
  const code = generateVerificationCode();
  await upsertEmailChange({
    userId,
    newEmail: email,
    codeHash: hashVerificationCode(userId, code),
    expiresAt: now + VERIFICATION_CODE_TTL_MS,
    sentAt: now,
  });
  try {
    await sendMail({ to: email, ...emailChangeEmail(current.name, code, email) });
  } catch (error) {
    if (previous === null) await deleteEmailChange(userId).catch(() => undefined);
    else
      await upsertEmailChange({
        userId,
        newEmail: previous.newEmail,
        codeHash: previous.codeHash,
        expiresAt: previous.expiresAt,
        sentAt: previous.sentAt,
      }).catch(() => undefined);
    throw error;
  }
  return { ok: true, email };
}

export async function confirmEmailChange(input: {
  userId: string;
  code: string;
}): Promise<{ ok: true; user: UserPublic } | Fail> {
  const code = input.code.trim();
  if (!isVerificationCode(code)) return fail("verification_invalid");
  const record = await findEmailChange(input.userId);
  if (record === null) return fail("verification_invalid");
  if (record.expiresAt <= Date.now()) {
    await deleteEmailChange(input.userId);
    return fail("verification_expired");
  }
  if (record.attempts >= VERIFICATION_MAX_ATTEMPTS) {
    await deleteEmailChange(input.userId);
    return fail("verification_invalid");
  }
  if (!verificationCodesMatch(record.codeHash, input.userId, code)) {
    const attempts = await incrementEmailChangeAttempts(input.userId);
    if (attempts >= VERIFICATION_MAX_ATTEMPTS) await deleteEmailChange(input.userId);
    return fail("verification_invalid");
  }
  const taken = await findUserByEmail(record.newEmail);
  if (taken && taken.id !== input.userId) {
    await deleteEmailChange(input.userId);
    return fail("email_taken");
  }
  const user = await updateUserEmail(input.userId, record.newEmail, Date.now());
  await deleteEmailChange(input.userId);
  await deleteVerificationCode(input.userId).catch(() => undefined);
  if (!user) return fail("not_found");
  return { ok: true, user };
}

// ---------- Password ----------

export async function changePassword(input: {
  userId: string;
  currentPassword: string;
  newPassword: string;
  keepTokenHash: string;
}): Promise<{ ok: true } | Fail> {
  const credential = await findCredentialById(input.userId);
  if (!credential) return fail("not_found");
  if (!verifyPassword(input.currentPassword, credential.passwordHash)) return fail("invalid_credentials");
  if (input.newPassword.length < MIN_PASSWORD_LENGTH) return fail("validation_error");
  await updateUserPasswordHash(input.userId, hashPassword(input.newPassword));
  // A password change signs out every other device; the caller keeps its own session.
  await deleteOtherSessions(input.userId, input.keepTokenHash);
  return { ok: true };
}

// ---------- Delete ----------

/**
 * Deletes the account: owned boards are removed (with their blobs), membership and sessions go with
 * the user row. Boards the user merely joined stay; their content is reassigned to the board owner.
 */
export interface DeletedBoard {
  boardId: string;
  memberIds: string[];
}

export async function deleteAccount(userId: string): Promise<{ ok: true; deletedBoards: DeletedBoard[] } | Fail> {
  const owned = await withTransaction(async (trx) => {
    const rows = await trx
      .selectFrom("boards as b")
      .leftJoin("board_members as m", "m.board_id", "b.id")
      .select([
        "b.id",
        (eb) =>
          eb.fn
            .coalesce(eb.fn.agg<string[]>("array_agg", ["m.user_id"]).filterWhere("m.user_id", "is not", null), sql<string[]>`'{}'::text[]`)
            .as("member_ids"),
      ])
      .where("b.owner_id", "=", userId)
      .groupBy("b.id")
      .execute();
    const boards: DeletedBoard[] = rows.map((row) => ({
      boardId: row.id,
      memberIds: (row.member_ids ?? []).filter((id) => id !== userId),
    }));
    if (boards.length > 0) {
      await trx.deleteFrom("boards").where("owner_id", "=", userId).execute();
    }
    await reassignUserContent(userId, trx);
    await deleteUserSessions(userId, trx);
    await deleteUser(userId, trx);
    return boards;
  });
  for (const board of owned) {
    await deleteObjectsByPrefix(`boards/${board.boardId}/`).catch(() => undefined);
  }
  await deleteObjectsByPrefix(avatarObjectPrefix(userId)).catch(() => undefined);
  return { ok: true, deletedBoards: owned };
}
