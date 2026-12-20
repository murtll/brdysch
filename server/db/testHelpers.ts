// Test-only: each test file runs in its own PostgreSQL schema so parallel files do not collide.
// Call `createTestSchema` BEFORE importing any module that reads `config` (the pool snapshots the URL).

import { Client } from "pg";

const DEFAULT_URL = "postgres://postgres:postgres@localhost:5432/brdysch";

function baseUrl(): string {
  return process.env["DATABASE_URL_TEST"]?.trim() || process.env["DATABASE_URL"]?.trim() || DEFAULT_URL;
}

export interface TestSchema {
  schema: string;
  cleanup: () => Promise<void>;
}

export async function createTestSchema(prefix: string): Promise<TestSchema> {
  const schema = `${prefix}_${Math.random().toString(36).slice(2, 10)}`.replace(/[^a-z0-9_]/gi, "_").toLowerCase();
  const base = baseUrl();
  const admin = new Client({ connectionString: base });
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.end();

  const scoped = new URL(base);
  scoped.searchParams.set("options", `-c search_path=${schema}`);
  process.env["DATABASE_URL"] = scoped.toString();
  process.env["DATABASE_URL_TEST"] = base;

  return {
    schema,
    cleanup: async () => {
      const drop = new Client({ connectionString: base });
      await drop.connect();
      await drop.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await drop.end();
    },
  };
}
