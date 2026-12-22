-- Element groups: members share a group id; locking a group locks every member.
ALTER TABLE elements ADD COLUMN IF NOT EXISTS group_id TEXT;
CREATE INDEX IF NOT EXISTS idx_elements_board_group ON elements (board_id, group_id) WHERE group_id IS NOT NULL;
