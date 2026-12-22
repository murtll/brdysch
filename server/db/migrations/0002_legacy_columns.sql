-- Columns added after the first deployments: safe to run on both fresh and existing databases.
-- Existing databases predate email verification: add the column once and treat current accounts as verified.
-- Existing databases predate email verification: add the column once and treat current accounts as verified.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'email_verified_at'
  ) THEN
    ALTER TABLE users ADD COLUMN email_verified_at BIGINT;
    UPDATE users SET email_verified_at = created_at;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'avatar_key'
  ) THEN
    ALTER TABLE users ADD COLUMN avatar_key TEXT;
    ALTER TABLE users ADD COLUMN avatar_updated_at BIGINT;
  END IF;
END $$;

-- Soft delete for boards (added with the duplicate/delete feature).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'boards' AND column_name = 'deleted_at'
  ) THEN
    ALTER TABLE boards ADD COLUMN deleted_at BIGINT;
  END IF;
END $$;
