-- Delegate user accounts, sessions and auth to brdysch-id.
-- Keep per-board app UI preferences (sidebar_position) locally in `user_preferences`.

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY,
  sidebar_position TEXT NOT NULL DEFAULT 'left',
  updated_at BIGINT NOT NULL
);

DO $$
BEGIN
  IF to_regclass('users') IS NOT NULL THEN
    INSERT INTO user_preferences (user_id, sidebar_position, updated_at)
    SELECT id, COALESCE(sidebar_position, 'left'), created_at FROM users
    ON CONFLICT (user_id) DO NOTHING;
  END IF;
END $$;

ALTER TABLE boards DROP CONSTRAINT IF EXISTS boards_owner_id_fkey;
ALTER TABLE board_members DROP CONSTRAINT IF EXISTS board_members_user_id_fkey;
ALTER TABLE invites DROP CONSTRAINT IF EXISTS invites_created_by_fkey;
ALTER TABLE uploads DROP CONSTRAINT IF EXISTS uploads_user_id_fkey;

DROP TABLE IF EXISTS email_change_codes CASCADE;
DROP TABLE IF EXISTS email_verification_codes CASCADE;
DROP TABLE IF EXISTS user_identities CASCADE;
DROP TABLE IF EXISTS sessions CASCADE;
DROP TABLE IF EXISTS users CASCADE;
