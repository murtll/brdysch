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

function readSmtpSecure(port: number): boolean {
  const raw = process.env.SMTP_SECURE?.trim().toLowerCase();
  if (raw === undefined || raw === "") return port === 465;
  return raw === "1" || raw === "true" || raw === "yes";
}

const nodeEnv = process.env.NODE_ENV?.trim() || "development";
const smtpPort = readInt("SMTP_PORT", 587);
const databaseUrl = process.env.DATABASE_URL?.trim() || "postgres://postgres:postgres@localhost:5432/brdysch";

export const config = {
  port: readInt("PORT", 3000),
  /** PostgreSQL connection string (e.g. postgres://user:pass@host:5432/brdysch). */
  databaseUrl,
  database: {
    poolMax: readInt("DATABASE_POOL_MAX", 10),
    /** Server-side statement timeout per query (ms, 0 disables). */
    statementTimeoutMs: readInt("DATABASE_STATEMENT_TIMEOUT_MS", 10_000),
    /** A transaction left idle longer than this is rolled back by Postgres (ms, 0 disables). */
    idleInTransactionTimeoutMs: readInt("DATABASE_IDLE_TX_TIMEOUT_MS", 30_000),
    /** Queries slower than this are logged by the Kysely logger (ms). */
    slowQueryMs: readInt("DATABASE_SLOW_QUERY_MS", 200),
  },
  /** Redis for the Socket.IO adapter, cross-node presence and rate limits; empty = single process. */
  redis: {
    url: process.env.REDIS_URL?.trim() || "",
    /** Separate password for URLs without credentials (infra passes REDIS_PASSWORD from a Secret). */
    password: process.env.REDIS_PASSWORD ?? "",
    /** Key namespace; test runs get a random suffix so parallel/restarted runs never share counters. */
    keyPrefix: `${process.env.REDIS_KEY_PREFIX?.trim() || "brdysch"}${nodeEnv === "test" ? `:test:${Math.random().toString(36).slice(2, 10)}` : ""}`,
  },
  /** S3-compatible object storage (RustFS by default) for uploaded media. */
  s3: {
    endpoint: process.env.S3_ENDPOINT?.trim() || "http://localhost:9000",
    region: process.env.S3_REGION?.trim() || "us-east-1",
    bucket: process.env.S3_BUCKET?.trim() || "brdysch-uploads",
    accessKeyId: process.env.S3_ACCESS_KEY?.trim() || "rustfsadmin",
    secretAccessKey: process.env.S3_SECRET_KEY?.trim() || "rustfsadmin",
    forcePathStyle: readBool("S3_FORCE_PATH_STYLE", true),
  },
  /** SMTP for transactional mail (email confirmation codes); empty host = dev log mode. */
  smtp: {
    host: process.env.SMTP_HOST?.trim() || "",
    port: smtpPort,
    secure: readSmtpSecure(smtpPort),
    user: process.env.SMTP_USER?.trim() || "",
    pass: process.env.SMTP_PASS ?? "",
    from: process.env.SMTP_FROM?.trim() || "Brdysch <no-reply@brdysch.local>",
    requireTls: readBool("SMTP_REQUIRE_TLS", true),
  },
  /** Google OAuth code flow; an empty client id hides the Google button (GET /auth/providers). */
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID?.trim() || "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() || "",
    /** Callback override; empty derives it from the request Host and COOKIE_SECURE (https). */
    redirectUri: process.env.GOOGLE_REDIRECT_URI?.trim() || "",
  },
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
