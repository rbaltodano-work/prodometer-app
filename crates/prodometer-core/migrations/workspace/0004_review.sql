-- Reviewing a task's changes: comments on lines of its commits, the files the person has
-- looked at, and the files the agent asked them to look at closely. The paths here are
-- labels for what Git reported; nothing opens a file by them.

-- Where a comment points: lines on one side of one file in one commit. The comment itself
-- is an ordinary row of task_comment, so an agent reads it with the task.
CREATE TABLE task_comment_anchor (
  comment_id    TEXT PRIMARY KEY REFERENCES task_comment(id) ON DELETE CASCADE,
  repository_id TEXT REFERENCES repository(id) ON DELETE SET NULL,
  commit_sha    TEXT NOT NULL
                CHECK (length(commit_sha) BETWEEN 7 AND 64 AND commit_sha NOT GLOB '*[^0-9a-f]*'),
  path          TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 1024 AND path NOT LIKE '/%'),
  -- old: the line numbers before the commit; new: after it.
  side          TEXT NOT NULL CHECK (side IN ('old','new')),
  line_start    INTEGER NOT NULL CHECK (line_start >= 1),
  line_end      INTEGER NOT NULL,
  CHECK (line_end >= line_start)
) STRICT;

-- A file in one of a task's commits that the person marked as looked at. A commit never
-- changes, so a later commit touching the same file starts out not looked at.
CREATE TABLE task_file_viewed (
  task_id    TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  commit_sha TEXT NOT NULL
             CHECK (length(commit_sha) BETWEEN 7 AND 64 AND commit_sha NOT GLOB '*[^0-9a-f]*'),
  path       TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 1024 AND path NOT LIKE '/%'),
  viewed_at  INTEGER NOT NULL,
  PRIMARY KEY (task_id, commit_sha, path)
) STRICT, WITHOUT ROWID;

-- Files the agent asked the reviewer to look at closely, with why, given when it submitted
-- the task for review. Replaced at each submission. Agent-reported: a pointer, not a finding.
CREATE TABLE task_review_focus (
  id         TEXT PRIMARY KEY,
  task_id    TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  path       TEXT NOT NULL
             CHECK (length(path) BETWEEN 1 AND 1024
                    AND path NOT LIKE '/%'
                    AND path <> '..'
                    AND path NOT LIKE '../%'
                    AND path NOT LIKE '%/../%'
                    AND path NOT LIKE '%/..'),
  note       TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  sort_order INTEGER NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX task_review_focus_task ON task_review_focus (task_id, sort_order);
