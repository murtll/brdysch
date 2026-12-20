import { resolve } from "node:path";

const DAY_MS = 24 * 60 * 60 * 1000;

function readInt(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function readBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (raw === undefined || raw === "") return fallback;
  return raw === "1" || raw === "true" || raw === "yes";
}

const dataDir = resolve(process.cwd(), process.env.DATA_DIR?.trim() || "./data");
const nodeEnv = process.env.NODE_ENV?.trim() || "development";

export const config = {
  port: readInt("PORT", 3000),
  dataDir,
  /** PostgreSQL connection string (e.g. postgres://user:pass@host:5432/brdysch). */
  databaseUrl: process.env.DATABASE_URL?.trim() || "postgres://postgres:postgres@localhost:5432/brdysch",
  uploadsDir: resolve(dataDir, "uploads"),
  cookieSecure: readBool("COOKIE_SECURE", nodeEnv === "production"),
  sessionTtlDays: readInt("SESSION_TTL_DAYS", 30),
  nodeEnv,
} as const;

export const isProduction = config.nodeEnv === "production";

export const sessionTtlMs = config.sessionTtlDays * DAY_MS;

/** Sessions closer to expiry than this are extended on use (§12 sliding renewal). */
export const SESSION_RENEW_THRESHOLD_MS = 15 * DAY_MS;

/** Built client, served in production with an SPA fallback. */
export const CLIENT_DIST_DIR = resolve(process.cwd(), "dist/client");
