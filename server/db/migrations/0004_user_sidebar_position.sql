-- Per-user docked edge for the tool sidebar; shared by every board the user opens.
ALTER TABLE users ADD COLUMN IF NOT EXISTS sidebar_position TEXT NOT NULL DEFAULT 'left';
