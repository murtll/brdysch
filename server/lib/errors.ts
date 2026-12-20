import type { ApiErrorCode } from "../../shared/types";

export const ERROR_STATUS: Record<ApiErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  validation_error: 400,
  conflict: 409,
  board_full: 413,
  email_taken: 409,
  invalid_credentials: 401,
  email_not_verified: 403,
  verification_invalid: 400,
  verification_expired: 410,
  oauth_failed: 400,
  oauth_unavailable: 503,
  too_many_attempts: 429,
  invite_invalid: 404,
  invite_expired: 410,
  invite_revoked: 410,
  invite_exhausted: 410,
  email_mismatch: 403,
  already_member: 409,
  upload_too_large: 413,
  unsupported_media_type: 415,
  internal_error: 500,
};

const DEFAULT_MESSAGES: Record<ApiErrorCode, string> = {
  unauthenticated: "Sign in to continue",
  forbidden: "You do not have access to this resource",
  not_found: "Not found",
  validation_error: "Invalid request",
  conflict: "That action is not allowed right now",
  board_full: "This board is full",
  email_taken: "An account with that email already exists",
  invalid_credentials: "Wrong email or password",
  email_not_verified: "Verify your email address to sign in",
  verification_invalid: "That verification code is not valid",
  verification_expired: "That verification code has expired. Request a new one",
  oauth_failed: "Google sign-in failed",
  oauth_unavailable: "Google sign-in is not configured",
  too_many_attempts: "Too many attempts, try again later",
  invite_invalid: "Invite link is not valid",
  invite_expired: "Invite link has expired",
  invite_revoked: "Invite link was revoked",
  invite_exhausted: "Invite link has been used up",
  email_mismatch: "This invite was sent to a different email",
  already_member: "You are already a member of this board",
  upload_too_large: "File is too large",
  unsupported_media_type: "That file type is not supported",
  internal_error: "Something went wrong",
};

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;

  constructor(code: ApiErrorCode, message?: string) {
    super(message ?? DEFAULT_MESSAGES[code]);
    this.name = "ApiError";
    this.code = code;
    this.status = ERROR_STATUS[code];
  }
}

export type Fail = { ok: false; error: ApiErrorCode };

export function fail(error: ApiErrorCode): Fail {
  return { ok: false, error };
}

function bodyRecord(body: unknown): Record<string, unknown> | null {
  return typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

/** Required JSON string field; throws `validation_error` when missing or mistyped. */
export function requireString(body: unknown, key: string): string {
  const value = bodyRecord(body)?.[key];
  if (typeof value !== "string") throw new ApiError("validation_error", `${key} must be a string`);
  return value;
}

/** Optional JSON string field; throws when present with the wrong type. */
export function optionalString(body: unknown, key: string): string | null {
  const value = bodyRecord(body)?.[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new ApiError("validation_error", `${key} must be a string`);
  return value;
}

/** Optional finite JSON number field; throws when present with the wrong type. */
export function optionalNumber(body: unknown, key: string): number | null {
  const value = bodyRecord(body)?.[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ApiError("validation_error", `${key} must be a number`);
  }
  return value;
}
