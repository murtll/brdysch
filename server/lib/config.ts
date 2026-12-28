import { resolve } from "node:path";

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

const nodeEnv = process.env.NODE_ENV?.trim() || "development";
const databaseUrl = process.env.DATABASE_URL?.trim() || "postgres://postgres:postgres@localhost:5432/brdysch";

export const config = {
  port: readInt("PORT", 3000),
  databaseUrl,
  database: {
    poolMax: readInt("DATABASE_POOL_MAX", 10),
    statementTimeoutMs: readInt("DATABASE_STATEMENT_TIMEOUT_MS", 10_000),
    idleInTransactionTimeoutMs: readInt("DATABASE_IDLE_TX_TIMEOUT_MS", 30_000),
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
  idServiceUrl: process.env.ID_SERVICE_URL?.trim().replace(/\/+$/, "") || "http://localhost:3002",
  idPublicUrl:
    process.env.ID_PUBLIC_URL?.trim().replace(/\/+$/, "") ||
    (nodeEnv === "production" ? "https://id.brdysch.online" : "http://localhost:5175"),
  officePublicUrl:
    process.env.OFFICE_PUBLIC_URL?.trim().replace(/\/+$/, "") ||
    (nodeEnv === "production" ? "https://office.brdysch.online" : "http://localhost:5174"),
  cardsPublicUrl:
    process.env.CARDS_PUBLIC_URL?.trim().replace(/\/+$/, "") ||
    (nodeEnv === "production" ? "https://cards.brdysch.online" : "http://localhost:5176"),
  cardsServiceUrl: process.env.CARDS_SERVICE_URL?.trim().replace(/\/+$/, "") || "",
  internalServiceToken: process.env.INTERNAL_SERVICE_TOKEN?.trim() || "",
  nodeEnv,
} as const;

export const isProduction = config.nodeEnv === "production";
export const CLIENT_DIST_DIR = resolve(process.cwd(), "dist/client");
