-- Per-user colour theme and per-board canvas background.
ALTER TABLE users ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'light';
ALTER TABLE boards ADD COLUMN IF NOT EXISTS background JSONB;
