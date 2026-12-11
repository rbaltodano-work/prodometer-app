-- When a repository document last changed on disk, as the file system reported it when
-- Prodometer last looked. Shown on the Context tab. Like the other last_seen columns it
-- describes the file; the file itself is never stored.

ALTER TABLE context_document ADD COLUMN last_modified_at INTEGER;
