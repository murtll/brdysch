-- Store shareable invite tokens so teachers can view and copy active links across sessions.
ALTER TABLE invites ADD COLUMN IF NOT EXISTS token TEXT;
