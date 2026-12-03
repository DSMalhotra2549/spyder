-- P108 (2026-12-04): Non-productive work (kind 'open') and Time waste (kind 'break') tags. SQLite can't change a
-- CHECK in place, so the column is rebuilt (no rows are deleted, so segments' ON DELETE CASCADE never fires).
ALTER TABLE sessions ADD COLUMN tag_new TEXT CHECK (tag_new IN ('gym', 'food', 'nonprod', 'waste'));
UPDATE sessions SET tag_new = tag;
ALTER TABLE sessions DROP COLUMN tag;
ALTER TABLE sessions RENAME COLUMN tag_new TO tag;
