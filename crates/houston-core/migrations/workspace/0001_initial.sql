-- Workspace database, initial schema.
-- One file per workspace. Nothing in here refers to another workspace.
--
-- Conventions:
--   * ids are UUIDv7 text
--   * timestamps are INTEGER unix epoch milliseconds, UTC
--   * calendar dates are TEXT 'YYYY-MM-DD', validated with date()
--   * money is INTEGER minor units (cents) plus an ISO 4217 currency code
--   * `version` columns support optimistic concurrency: writers compare then increment
--   * actor kinds are 'human', 'agent', 'integration', 'system'
--
-- The connection must run with `PRAGMA foreign_keys = ON`.

CREATE TABLE workspace_meta (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  workspace_id TEXT NOT NULL,
  created_at   INTEGER NOT NULL
) STRICT;

-- ---------------------------------------------------------------------------
-- Projects, repositories, milestones
-- ---------------------------------------------------------------------------

CREATE TABLE project (
  id                  TEXT PRIMARY KEY,
  -- Short prefix for task identifiers, e.g. 'EASE' gives 'EASE-12'.
  key                 TEXT NOT NULL UNIQUE
                      CHECK (length(key) BETWEEN 2 AND 8
                             AND key GLOB '[A-Z]*'
                             AND key NOT GLOB '*[^A-Z0-9]*'),
  name                TEXT NOT NULL CHECK (length(trim(name)) > 0),
  description         TEXT NOT NULL DEFAULT '',
  business_purpose    TEXT NOT NULL DEFAULT '',
  status              TEXT NOT NULL DEFAULT 'planning'
                      CHECK (status IN ('planning','active','on_hold','maintenance','completed','archived')),
  priority            TEXT NOT NULL DEFAULT 'medium'
                      CHECK (priority IN ('low','medium','high','urgent')),
  start_date          TEXT CHECK (start_date IS NULL OR start_date IS date(start_date)),
  target_date         TEXT CHECK (target_date IS NULL OR target_date IS date(target_date)),
  -- How the progress figure shown in the UI is produced. Never silently defaulted to 'tasks'.
  progress_method     TEXT NOT NULL DEFAULT 'manual'
                      CHECK (progress_method IN ('manual','milestones','tasks')),
  manual_progress_pct INTEGER CHECK (manual_progress_pct IS NULL OR manual_progress_pct BETWEEN 0 AND 100),
  next_task_number    INTEGER NOT NULL DEFAULT 1 CHECK (next_task_number >= 1),
  version             INTEGER NOT NULL DEFAULT 1,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL
) STRICT;

CREATE TABLE repository (
  id             TEXT PRIMARY KEY,
  project_id     TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  name           TEXT NOT NULL CHECK (length(trim(name)) > 0),
  -- e.g. 'frontend', 'backend', 'infrastructure'. Free text.
  role           TEXT NOT NULL DEFAULT '',
  local_path     TEXT,
  remote_url     TEXT,
  github_owner   TEXT,
  github_repo    TEXT,
  default_branch TEXT,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  CHECK (local_path IS NOT NULL OR remote_url IS NOT NULL),
  CHECK ((github_owner IS NULL) = (github_repo IS NULL))
) STRICT;

CREATE UNIQUE INDEX repository_project_path ON repository (project_id, local_path) WHERE local_path IS NOT NULL;
CREATE INDEX repository_project ON repository (project_id);

CREATE TABLE milestone (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  title        TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description  TEXT NOT NULL DEFAULT '',
  target_date  TEXT CHECK (target_date IS NULL OR target_date IS date(target_date)),
  -- Relative size used by milestone-based progress.
  weight       INTEGER NOT NULL DEFAULT 1 CHECK (weight >= 1),
  sort_order   INTEGER NOT NULL DEFAULT 0,
  completed_at INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
) STRICT;

CREATE INDEX milestone_project ON milestone (project_id, sort_order);

-- ---------------------------------------------------------------------------
-- Agent credentials and sessions
-- ---------------------------------------------------------------------------

-- A credential is what a human issues to an agent client. Only a hash of the token is stored.
CREATE TABLE agent_credential (
  id           TEXT PRIMARY KEY,
  label        TEXT NOT NULL CHECK (length(trim(label)) > 0),
  token_hash   TEXT NOT NULL UNIQUE,
  -- First characters of the token, shown in the UI so a human can tell credentials apart.
  token_hint   TEXT NOT NULL,
  access       TEXT NOT NULL DEFAULT 'standard' CHECK (access IN ('read_only','standard')),
  all_projects INTEGER NOT NULL DEFAULT 0 CHECK (all_projects IN (0,1)),
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at   INTEGER
) STRICT;

CREATE TABLE agent_credential_project (
  credential_id TEXT NOT NULL REFERENCES agent_credential(id) ON DELETE CASCADE,
  project_id    TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  PRIMARY KEY (credential_id, project_id)
) STRICT, WITHOUT ROWID;

-- What an agent has told Houston about itself. Everything here is self-reported.
-- "Stale" is not stored: it is derived from last_seen_at when the row is read.
CREATE TABLE agent_session (
  id                TEXT PRIMARY KEY,
  credential_id     TEXT NOT NULL REFERENCES agent_credential(id),
  project_id        TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  repository_id     TEXT REFERENCES repository(id) ON DELETE SET NULL,
  task_id           TEXT REFERENCES task(id) ON DELETE SET NULL,
  agent_name        TEXT NOT NULL CHECK (length(trim(agent_name)) > 0),
  client_name       TEXT NOT NULL DEFAULT '',
  working_directory TEXT,
  branch            TEXT,
  intended_scope    TEXT NOT NULL DEFAULT '',
  reported_status   TEXT NOT NULL DEFAULT 'idle'
                    CHECK (reported_status IN ('idle','working','blocked','awaiting_review','completed')),
  status_note       TEXT NOT NULL DEFAULT '',
  started_at        INTEGER NOT NULL,
  last_seen_at      INTEGER NOT NULL,
  ended_at          INTEGER,
  end_reason        TEXT CHECK (end_reason IS NULL OR end_reason IN ('agent','human','stale_recovery','credential_revoked')),
  CHECK ((ended_at IS NULL) = (end_reason IS NULL))
) STRICT;

CREATE INDEX agent_session_project ON agent_session (project_id, ended_at);
CREATE INDEX agent_session_credential ON agent_session (credential_id);

-- Paths an agent says it intends to touch. Used only for advisory overlap warnings.
CREATE TABLE work_scope (
  id            TEXT PRIMARY KEY,
  session_id    TEXT NOT NULL REFERENCES agent_session(id) ON DELETE CASCADE,
  repository_id TEXT REFERENCES repository(id) ON DELETE CASCADE,
  -- Repository-relative path or directory prefix, forward slashes.
  path_pattern  TEXT NOT NULL CHECK (length(path_pattern) > 0),
  created_at    INTEGER NOT NULL
) STRICT;

CREATE INDEX work_scope_session ON work_scope (session_id);

-- ---------------------------------------------------------------------------
-- Tasks
-- ---------------------------------------------------------------------------

CREATE TABLE task (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  repository_id       TEXT REFERENCES repository(id) ON DELETE SET NULL,
  milestone_id        TEXT REFERENCES milestone(id) ON DELETE SET NULL,
  -- Per-project sequence; with project.key it forms the display id.
  number              INTEGER NOT NULL CHECK (number >= 1),
  title               TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description         TEXT NOT NULL DEFAULT '',
  acceptance_criteria TEXT NOT NULL DEFAULT '',
  status              TEXT NOT NULL DEFAULT 'backlog'
                      CHECK (status IN ('backlog','todo','in_progress','in_review','done')),
  priority            TEXT NOT NULL DEFAULT 'medium'
                      CHECK (priority IN ('low','medium','high','urgent')),
  due_date            TEXT CHECK (due_date IS NULL OR due_date IS date(due_date)),
  -- Position within a status column. Lexicographically ordered string (fractional index).
  rank                TEXT NOT NULL,

  -- Assignment. An agent assignment always points at the session that claimed it.
  assignee_kind       TEXT CHECK (assignee_kind IS NULL OR assignee_kind IN ('human','agent')),
  assignee_session_id TEXT REFERENCES agent_session(id),
  claimed_at          INTEGER,

  -- Blocked is orthogonal to status, so a blocked task keeps its place in the workflow.
  is_blocked          INTEGER NOT NULL DEFAULT 0 CHECK (is_blocked IN (0,1)),
  blocked_reason      TEXT,
  blocked_at          INTEGER,

  -- Review.
  review_state        TEXT CHECK (review_state IS NULL OR review_state IN ('pending','approved','changes_requested')),
  review_summary      TEXT,
  review_submitted_at INTEGER,
  review_note         TEXT,
  reviewed_at         INTEGER,

  -- Completion. Only a human can complete a task; the schema refuses anything else.
  completed_at        INTEGER,
  completed_by_kind   TEXT CHECK (completed_by_kind IS NULL OR completed_by_kind = 'human'),

  created_by_kind     TEXT NOT NULL DEFAULT 'human'
                      CHECK (created_by_kind IN ('human','agent','integration','system')),
  version             INTEGER NOT NULL DEFAULT 1,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL,

  UNIQUE (project_id, number),
  CHECK ((assignee_kind IS 'agent') = (assignee_session_id IS NOT NULL)),
  CHECK ((assignee_kind IS NULL) = (claimed_at IS NULL)),
  CHECK (is_blocked = 0 OR (blocked_reason IS NOT NULL AND length(trim(blocked_reason)) > 0)),
  CHECK ((status = 'done') = (completed_at IS NOT NULL)),
  CHECK (status <> 'done' OR completed_by_kind IS 'human'),
  CHECK (status <> 'in_review' OR review_state IS 'pending')
) STRICT;

CREATE INDEX task_board ON task (project_id, status, rank);
CREATE INDEX task_status ON task (status, rank);
CREATE INDEX task_due ON task (due_date) WHERE due_date IS NOT NULL AND status <> 'done';
CREATE INDEX task_assignee_session ON task (assignee_session_id) WHERE assignee_session_id IS NOT NULL;

CREATE TABLE task_checklist_item (
  id         TEXT PRIMARY KEY,
  task_id    TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  text       TEXT NOT NULL CHECK (length(trim(text)) > 0),
  is_done    INTEGER NOT NULL DEFAULT 0 CHECK (is_done IN (0,1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE INDEX task_checklist_task ON task_checklist_item (task_id, sort_order);

-- Comments, progress notes, blocker reports and review notes share one table.
CREATE TABLE task_comment (
  id                TEXT PRIMARY KEY,
  task_id           TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL DEFAULT 'comment'
                    CHECK (kind IN ('comment','progress','blocker','review')),
  author_kind       TEXT NOT NULL CHECK (author_kind IN ('human','agent','system')),
  author_session_id TEXT REFERENCES agent_session(id) ON DELETE SET NULL,
  author_label      TEXT NOT NULL DEFAULT '',
  body              TEXT NOT NULL CHECK (length(trim(body)) > 0),
  created_at        INTEGER NOT NULL
) STRICT;

CREATE INDEX task_comment_task ON task_comment (task_id, created_at);

-- task_id cannot start until depends_on_task_id is done. Cycles are rejected by the service.
CREATE TABLE task_dependency (
  task_id            TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  depends_on_task_id TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  created_at         INTEGER NOT NULL,
  PRIMARY KEY (task_id, depends_on_task_id),
  CHECK (task_id <> depends_on_task_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX task_dependency_reverse ON task_dependency (depends_on_task_id);

-- Commits and pull requests linked to a task.
CREATE TABLE task_link (
  id                  TEXT PRIMARY KEY,
  task_id             TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  kind                TEXT NOT NULL CHECK (kind IN ('commit','pull_request')),
  repository_id       TEXT REFERENCES repository(id) ON DELETE SET NULL,
  commit_sha          TEXT CHECK (commit_sha IS NULL
                                  OR (length(commit_sha) BETWEEN 7 AND 64 AND commit_sha NOT GLOB '*[^0-9a-f]*')),
  url                 TEXT,
  title               TEXT NOT NULL DEFAULT '',
  added_by_kind       TEXT NOT NULL CHECK (added_by_kind IN ('human','agent','integration')),
  added_by_session_id TEXT REFERENCES agent_session(id) ON DELETE SET NULL,
  created_at          INTEGER NOT NULL,
  CHECK ((kind = 'commit' AND commit_sha IS NOT NULL) OR (kind = 'pull_request' AND url IS NOT NULL))
) STRICT;

CREATE UNIQUE INDEX task_link_unique ON task_link (task_id, kind, coalesce(commit_sha, ''), coalesce(url, ''));

-- ---------------------------------------------------------------------------
-- Context
-- ---------------------------------------------------------------------------

-- Database-backed context. Persistent records change only through human edits or approved
-- proposals; working records may be updated by authorized agents; historical records are
-- append-only (see trigger below).
CREATE TABLE context_record (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  category              TEXT NOT NULL CHECK (category IN ('persistent','working','historical')),
  -- Free-form tag such as 'architecture', 'conventions', 'known_bugs', 'decision'.
  kind                  TEXT NOT NULL DEFAULT 'note',
  title                 TEXT NOT NULL CHECK (length(trim(title)) > 0),
  body                  TEXT NOT NULL DEFAULT '',
  content_hash          TEXT NOT NULL,
  -- A historical record that corrects an earlier one points at it instead of rewriting it.
  supersedes_id         TEXT REFERENCES context_record(id) ON DELETE SET NULL,
  sort_order            INTEGER NOT NULL DEFAULT 0,
  created_by_kind       TEXT NOT NULL CHECK (created_by_kind IN ('human','agent','system')),
  created_by_session_id TEXT REFERENCES agent_session(id) ON DELETE SET NULL,
  version               INTEGER NOT NULL DEFAULT 1,
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL,
  archived_at           INTEGER
) STRICT;

CREATE INDEX context_record_project ON context_record (project_id, category, sort_order);

CREATE TRIGGER context_record_historical_immutable
BEFORE UPDATE OF title, body, content_hash, category, kind, project_id, created_at ON context_record
WHEN OLD.category = 'historical'
BEGIN
  SELECT RAISE(ABORT, 'historical context records are append-only');
END;

-- A file in an associated repository (AGENTS.md and similar). The file on disk is the
-- authority; Houston stores only where it is and what it last looked like.
CREATE TABLE context_document (
  id              TEXT PRIMARY KEY,
  repository_id   TEXT NOT NULL REFERENCES repository(id) ON DELETE CASCADE,
  -- Repository-relative, forward slashes. The service also canonicalizes on every access;
  -- this check is defense in depth.
  relative_path   TEXT NOT NULL
                  CHECK (length(relative_path) > 0
                         AND relative_path NOT LIKE '/%'
                         AND relative_path NOT LIKE '%\%'
                         AND relative_path NOT LIKE '%:%'
                         AND relative_path <> '..'
                         AND relative_path NOT LIKE '../%'
                         AND relative_path NOT LIKE '%/../%'
                         AND relative_path NOT LIKE '%/..'),
  kind            TEXT NOT NULL DEFAULT 'agents_md' CHECK (kind IN ('agents_md','document')),
  last_seen_hash  TEXT,
  last_seen_size  INTEGER,
  last_checked_at INTEGER,
  is_missing      INTEGER NOT NULL DEFAULT 0 CHECK (is_missing IN (0,1)),
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  UNIQUE (repository_id, relative_path)
) STRICT;

-- Snapshots of a record or document over time. Never updated.
CREATE TABLE context_revision (
  id               TEXT PRIMARY KEY,
  record_id        TEXT REFERENCES context_record(id) ON DELETE CASCADE,
  document_id      TEXT REFERENCES context_document(id) ON DELETE CASCADE,
  content          TEXT NOT NULL,
  content_hash     TEXT NOT NULL,
  source           TEXT NOT NULL
                   CHECK (source IN ('initial','houston_edit','agent_update','approved_proposal','external_change')),
  actor_kind       TEXT NOT NULL CHECK (actor_kind IN ('human','agent','system')),
  actor_session_id TEXT REFERENCES agent_session(id) ON DELETE SET NULL,
  proposal_id      TEXT REFERENCES context_proposal(id) ON DELETE SET NULL,
  created_at       INTEGER NOT NULL,
  CHECK ((record_id IS NULL) <> (document_id IS NULL))
) STRICT;

CREATE INDEX context_revision_record ON context_revision (record_id, created_at) WHERE record_id IS NOT NULL;
CREATE INDEX context_revision_document ON context_revision (document_id, created_at) WHERE document_id IS NOT NULL;

CREATE TRIGGER context_revision_immutable
BEFORE UPDATE OF content, content_hash, source, actor_kind, record_id, document_id, created_at ON context_revision
BEGIN
  SELECT RAISE(ABORT, 'context revisions are immutable');
END;

-- An agent's request to change persistent context or an associated document.
CREATE TABLE context_proposal (
  id                     TEXT PRIMARY KEY,
  project_id             TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  target_kind            TEXT NOT NULL CHECK (target_kind IN ('record','document','new_record')),
  record_id              TEXT REFERENCES context_record(id) ON DELETE CASCADE,
  document_id            TEXT REFERENCES context_document(id) ON DELETE CASCADE,
  new_record_title       TEXT,
  new_record_kind        TEXT,
  proposed_content       TEXT NOT NULL,
  -- What the target looked like when the proposal was made. Approval re-checks the hash;
  -- a mismatch becomes a conflict instead of an overwrite.
  base_hash              TEXT,
  base_content           TEXT,
  rationale              TEXT NOT NULL DEFAULT '',
  status                 TEXT NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending','approved','rejected','conflicted','withdrawn')),
  proposed_by_session_id TEXT REFERENCES agent_session(id) ON DELETE SET NULL,
  proposed_by_label      TEXT NOT NULL DEFAULT '',
  -- Set when the human edited the proposal before approving it.
  applied_content        TEXT,
  decision_note          TEXT,
  decided_at             INTEGER,
  version                INTEGER NOT NULL DEFAULT 1,
  created_at             INTEGER NOT NULL,
  updated_at             INTEGER NOT NULL,
  CHECK ((target_kind = 'record'     AND record_id IS NOT NULL AND document_id IS NULL AND base_hash IS NOT NULL)
      OR (target_kind = 'document'   AND document_id IS NOT NULL AND record_id IS NULL AND base_hash IS NOT NULL)
      OR (target_kind = 'new_record' AND record_id IS NULL AND document_id IS NULL AND new_record_title IS NOT NULL)),
  CHECK ((status IN ('approved','rejected','withdrawn')) = (decided_at IS NOT NULL))
) STRICT;

CREATE INDEX context_proposal_status ON context_proposal (project_id, status);

-- ---------------------------------------------------------------------------
-- Activity and Inbox
-- ---------------------------------------------------------------------------

-- What happened. An audit history, not a debug log. Append-only.
CREATE TABLE activity_event (
  id               TEXT PRIMARY KEY,
  occurred_at      INTEGER NOT NULL,
  event_type       TEXT NOT NULL CHECK (length(event_type) > 0),
  source           TEXT NOT NULL CHECK (source IN ('human','agent','integration','system')),
  actor_label      TEXT NOT NULL DEFAULT '',
  actor_session_id TEXT REFERENCES agent_session(id) ON DELETE SET NULL,
  project_id       TEXT REFERENCES project(id) ON DELETE CASCADE,
  entity_kind      TEXT,
  entity_id        TEXT,
  description      TEXT NOT NULL CHECK (length(trim(description)) > 0),
  metadata         TEXT CHECK (metadata IS NULL OR json_valid(metadata)),
  -- Set for integration events so the same remote event is recorded once.
  dedupe_key       TEXT UNIQUE
) STRICT;

CREATE INDEX activity_time ON activity_event (occurred_at DESC, id DESC);
CREATE INDEX activity_project_time ON activity_event (project_id, occurred_at DESC);
CREATE INDEX activity_type_time ON activity_event (event_type, occurred_at DESC);

CREATE TRIGGER activity_event_immutable
BEFORE UPDATE OF occurred_at, event_type, source, actor_label, project_id, entity_kind, entity_id, description, metadata
ON activity_event
BEGIN
  SELECT RAISE(ABORT, 'activity events are append-only');
END;

-- What needs attention.
CREATE TABLE notification (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL
              CHECK (kind IN ('context_approval','task_review','agent_blocker','stale_claim','scope_overlap',
                              'deadline','integration_problem','github','document_changed','manual_request')),
  severity    TEXT NOT NULL DEFAULT 'attention' CHECK (severity IN ('info','attention','urgent')),
  title       TEXT NOT NULL CHECK (length(trim(title)) > 0),
  body        TEXT NOT NULL DEFAULT '',
  project_id  TEXT REFERENCES project(id) ON DELETE CASCADE,
  entity_kind TEXT,
  entity_id   TEXT,
  is_read     INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0,1)),
  state       TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','resolved','dismissed')),
  -- One open notification per underlying thing, e.g. 'task_review:<task id>'.
  dedupe_key  TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  closed_at   INTEGER,
  CHECK ((state = 'open') = (closed_at IS NULL))
) STRICT;

CREATE UNIQUE INDEX notification_open_dedupe ON notification (dedupe_key) WHERE dedupe_key IS NOT NULL AND state = 'open';
CREATE INDEX notification_inbox ON notification (state, created_at DESC);

-- ---------------------------------------------------------------------------
-- Communications
-- ---------------------------------------------------------------------------

CREATE TABLE communication (
  id           TEXT PRIMARY KEY,
  project_id   TEXT REFERENCES project(id) ON DELETE SET NULL,
  channel      TEXT NOT NULL DEFAULT 'other'
               CHECK (channel IN ('in_person','email','chat','phone','meeting','other')),
  counterpart  TEXT NOT NULL DEFAULT '',
  subject      TEXT NOT NULL CHECK (length(trim(subject)) > 0),
  body         TEXT NOT NULL DEFAULT '',
  occurred_at  INTEGER NOT NULL,
  is_request   INTEGER NOT NULL DEFAULT 0 CHECK (is_request IN (0,1)),
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','converted','archived')),
  -- Link back to an original message once an integration supplies one. Untrusted content.
  external_ref TEXT,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
) STRICT;

CREATE INDEX communication_project ON communication (project_id, occurred_at DESC);

CREATE TABLE communication_task (
  communication_id TEXT NOT NULL REFERENCES communication(id) ON DELETE CASCADE,
  task_id          TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  created_at       INTEGER NOT NULL,
  PRIMARY KEY (communication_id, task_id)
) STRICT, WITHOUT ROWID;

-- ---------------------------------------------------------------------------
-- Business value
-- ---------------------------------------------------------------------------

-- One manually entered estimate or verified figure. Projected and verified amounts are
-- separate rows and are never summed together.
CREATE TABLE value_entry (
  id             TEXT PRIMARY KEY,
  project_id     TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  category       TEXT NOT NULL
                 CHECK (category IN ('vendor_quote','implementation_cost','recurring_vendor_cost',
                                     'internal_maintenance_cost','actual_internal_expense',
                                     'cost_avoidance','savings','revenue','hours_saved','operational_improvement')),
  certainty      TEXT NOT NULL DEFAULT 'projected' CHECK (certainty IN ('projected','verified')),
  label          TEXT NOT NULL CHECK (length(trim(label)) > 0),
  amount_minor   INTEGER CHECK (amount_minor IS NULL OR amount_minor >= 0),
  currency       TEXT NOT NULL DEFAULT 'USD' CHECK (length(currency) = 3 AND currency NOT GLOB '*[^A-Z]*'),
  -- Hours saved per period, in hundredths of an hour, for the 'hours_saved' category.
  hours_hundredths INTEGER CHECK (hours_hundredths IS NULL OR hours_hundredths >= 0),
  cadence        TEXT NOT NULL DEFAULT 'one_time' CHECK (cadence IN ('one_time','monthly','annual')),
  -- Yearly escalation in basis points (300 = 3%). Applies to recurring amounts.
  escalation_bps INTEGER NOT NULL DEFAULT 0 CHECK (escalation_bps BETWEEN -10000 AND 100000),
  period_start   TEXT CHECK (period_start IS NULL OR period_start IS date(period_start)),
  period_end     TEXT CHECK (period_end IS NULL OR period_end IS date(period_end)),
  assumptions    TEXT NOT NULL DEFAULT '',
  source         TEXT NOT NULL DEFAULT '',
  evidence       TEXT NOT NULL DEFAULT '',
  verified_at    INTEGER,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  CHECK ((certainty = 'verified') = (verified_at IS NOT NULL)),
  CHECK (certainty <> 'verified' OR length(trim(evidence)) > 0),
  CHECK (period_start IS NULL OR period_end IS NULL OR period_start <= period_end),
  CHECK ((category = 'hours_saved') = (hours_hundredths IS NOT NULL)),
  CHECK (category IN ('hours_saved','operational_improvement') OR amount_minor IS NOT NULL)
) STRICT;

CREATE INDEX value_entry_project ON value_entry (project_id);

-- ---------------------------------------------------------------------------
-- Integrations and settings
-- ---------------------------------------------------------------------------

-- Secrets are never stored here: credential_ref names an entry in the OS credential store.
CREATE TABLE integration_config (
  id               TEXT PRIMARY KEY,
  kind             TEXT NOT NULL UNIQUE CHECK (kind IN ('github')),
  base_url         TEXT NOT NULL,
  account_label    TEXT NOT NULL DEFAULT '',
  credential_ref   TEXT,
  is_enabled       INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0,1)),
  last_success_at  INTEGER,
  last_attempt_at  INTEGER,
  last_error       TEXT,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
) STRICT;

-- Cached remote responses. fetched_at is always shown so stale data is never passed off as current.
CREATE TABLE integration_cache (
  id               TEXT PRIMARY KEY,
  integration_kind TEXT NOT NULL,
  cache_key        TEXT NOT NULL,
  repository_id    TEXT REFERENCES repository(id) ON DELETE CASCADE,
  etag             TEXT,
  payload          TEXT NOT NULL CHECK (json_valid(payload)),
  fetched_at       INTEGER NOT NULL,
  UNIQUE (integration_kind, cache_key)
) STRICT;

CREATE TABLE setting (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
