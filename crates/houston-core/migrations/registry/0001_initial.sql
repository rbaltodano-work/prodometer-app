-- Registry database: the list of workspaces on this machine.
-- It holds no project data. Each workspace keeps its data in its own database file.
--
-- Conventions (shared with the workspace schema):
--   * ids are UUIDv7 text
--   * timestamps are INTEGER unix epoch milliseconds, UTC

CREATE TABLE workspace (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL CHECK (length(trim(name)) > 0),
  -- File name only, never a path: the file lives in the app's workspaces folder.
  file_name      TEXT NOT NULL UNIQUE
                 CHECK (file_name NOT LIKE '%/%' AND file_name NOT LIKE '%\%' AND file_name NOT LIKE '%..%'),
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  last_opened_at INTEGER,
  archived_at    INTEGER
) STRICT;

-- Names are unique among workspaces that are not archived.
CREATE UNIQUE INDEX workspace_active_name ON workspace (name COLLATE NOCASE) WHERE archived_at IS NULL;

CREATE TABLE app_setting (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
