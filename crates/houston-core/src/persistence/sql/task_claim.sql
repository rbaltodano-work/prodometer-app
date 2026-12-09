-- Atomically claim a task for an agent session.
-- Parameters: :task_id, :session_id, :now
-- Returns one row when the claim succeeded and no rows when it did not. A single UPDATE
-- is atomic in SQLite, so two sessions can never both receive a row for the same task.
UPDATE task
SET assignee_kind       = 'agent',
    assignee_session_id = :session_id,
    claimed_at          = :now,
    status              = CASE WHEN status IN ('backlog', 'todo') THEN 'in_progress' ELSE status END,
    version             = version + 1,
    updated_at          = :now
WHERE id = :task_id
  AND assignee_kind IS NULL
  AND is_blocked = 0
  AND status IN ('backlog', 'todo', 'in_progress')
  AND NOT EXISTS (
    SELECT 1
    FROM task_dependency d
    JOIN task dep ON dep.id = d.depends_on_task_id
    WHERE d.task_id = task.id
      AND dep.status <> 'done'
  )
RETURNING id, status, version;
