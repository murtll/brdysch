import { randomBytes } from "node:crypto";
import type { UserPublic } from "../../shared/types";
import type { GoogleClaims } from "../auth/google";
import { GOOGLE_PROVIDER, findIdentity, linkIdentity } from "../db/identities";
import { withTransaction } from "../db/index";
import { findUserByEmail, findUserById, insertUser, markEmailVerified } from "../db/users";
import { newId } from "../lib/ids";

// Google accounts have no local password; this marker is not a valid scrypt hash, so password login
// simply never matches for such accounts.
const GOOGLE_PASSWORD_MARKER = "!google-oauth";

/** Resolves a verified Google profile to a local user, creating or linking the account as needed. */
export async function signInWithGoogle(claims: GoogleClaims): Promise<UserPublic> {
  return withTransaction(async (db) => {
    const existing = await findIdentity(GOOGLE_PROVIDER, claims.sub, db);
    if (existing) {
      const linked = await findUserById(existing.userId, db);
      if (linked) return linked;
    }

    if (!claims.emailVerified) throw new Error("google email is not verified");

    const now = Date.now();
    let user = await findUserByEmail(claims.email, db);
    if (user) {
      // Google vouches for the address, so linking proves ownership of the local account too.
      await markEmailVerified(user.id, now, db);
    } else {
      user = await insertUser(
        {
          id: newId(),
          email: claims.email,
          name: claims.name,
          passwordHash: `${GOOGLE_PASSWORD_MARKER}:${randomBytes(16).toString("base64url")}`,
          createdAt: now,
          emailVerified: true,
        },
        db,
      );
    }
    await linkIdentity(
      { provider: GOOGLE_PROVIDER, subject: claims.sub, userId: user.id, email: user.email, createdAt: now },
      db,
    );
    return user;
  });
}
