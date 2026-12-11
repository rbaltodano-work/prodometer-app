//! Tasks: the board, the lifecycle, review, and the details hanging off a task.
//!
//! Every change is checked by a rule in `domain::task` first. The schema checks the most
//! important ones again, so a mistake here cannot complete a task without a human.

use rusqlite::{named_params, params, Connection, OptionalExtension, Row};

use super::clock::new_id;
use super::error::{ServiceError, ServiceResult};
use super::projects::load_project;
use super::records::{
    AssigneeFilter, ChecklistItem, CommentAnchor, CommentKind, DependencyRef, LineSide, LinkKind,
    ReviewFocus, ReviewState, Task, TaskAssignee, TaskComment, TaskDetail, TaskFilter, TaskInput, TaskLink,
    TaskPatch, TaskPlacement,
};
use super::workspace::{parse_column, Event, WorkspaceService};
use crate::domain::input;
use crate::domain::project::ProjectStatus;
use crate::domain::rank;
use crate::domain::task::{self as rules, Assignee, Priority, ReviewDecision, TaskFacts, TaskStatus};
use crate::domain::{Actor, ActorKind};
use crate::persistence::TASK_CLAIM_SQL;

pub(super) const TASK_SELECT: &str = "SELECT t.*, p.key AS project_key, s.agent_name AS agent_name
     FROM task t
     JOIN project p ON p.id = t.project_id
     LEFT JOIN agent_session s ON s.id = t.assignee_session_id";

impl WorkspaceService {
    // ---- Reading -----------------------------------------------------------

    /// Tasks in board order. Without a project, tasks in archived projects are left out
    /// unless asked for.
    pub fn list_tasks(&self, actor: &Actor, filter: &TaskFilter) -> ServiceResult<Vec<Task>> {
        if let Some(project_id) = filter.project_id.as_deref() {
            actor.require_project_read(project_id)?;
        }
        let (assignee_kind, session) = match &filter.assignee {
            None => (None, None),
            Some(AssigneeFilter::Human) => (Some("human"), None),
            Some(AssigneeFilter::Unassigned) => (Some("none"), None),
            Some(AssigneeFilter::Session(id)) => (Some("agent"), Some(id.as_str())),
        };
        let sql = format!(
            "{TASK_SELECT}
             WHERE (?1 IS NULL OR t.project_id = ?1)
               AND (?1 IS NOT NULL OR ?2 = 1 OR p.status <> 'archived')
               AND (?3 IS NULL OR t.status = ?3)
               AND (?4 IS NULL OR t.priority = ?4)
               AND (?5 IS NULL OR t.repository_id = ?5)
               AND (?6 = 0 OR t.is_blocked = 1)
               AND (?7 IS NULL
                    OR (?7 = 'none' AND t.assignee_kind IS NULL)
                    OR (?7 = 'human' AND t.assignee_kind = 'human')
                    OR (?7 = 'agent' AND t.assignee_session_id = ?8))
             ORDER BY t.rank, t.created_at, t.id"
        );
        let mut stmt = self.conn().prepare(&sql)?;
        let rows = stmt.query_map(
            params![
                filter.project_id,
                filter.include_archived_projects,
                filter.status.map(TaskStatus::as_str),
                filter.priority.map(Priority::as_str),
                filter.repository_id,
                filter.blocked_only,
                assignee_kind,
                session,
            ],
            task_from_row,
        )?;
        let mut tasks = Vec::new();
        for task in rows {
            let task = task?;
            if !actor.can_see_project(&task.project_id) {
                continue;
            }
            if filter.available_only && !rules::is_claimable(&facts(self.conn(), &task)?) {
                continue;
            }
            tasks.push(task);
        }
        Ok(tasks)
    }

    pub fn get_task(&self, actor: &Actor, id: &str) -> ServiceResult<TaskDetail> {
        let conn = self.conn();
        let task = visible_task(conn, actor, id)?;
        let mut stmt = conn.prepare(
            "SELECT * FROM task_checklist_item WHERE task_id = ?1 ORDER BY sort_order, created_at, id",
        )?;
        let checklist = stmt.query_map([id], checklist_from_row)?.collect::<rusqlite::Result<_>>()?;
        let mut stmt =
            conn.prepare(&format!("{COMMENT_SELECT} WHERE c.task_id = ?1 ORDER BY c.created_at, c.id"))?;
        let comments = stmt.query_map([id], comment_from_row)?.collect::<rusqlite::Result<_>>()?;
        let mut stmt = conn.prepare("SELECT * FROM task_link WHERE task_id = ?1 ORDER BY created_at, id")?;
        let links = stmt.query_map([id], link_from_row)?.collect::<rusqlite::Result<_>>()?;
        let mut stmt = conn.prepare(
            "SELECT d.id, p.key || '-' || d.number, d.title, d.status
             FROM task_dependency x
             JOIN task d ON d.id = x.depends_on_task_id
             JOIN project p ON p.id = d.project_id
             WHERE x.task_id = ?1
             ORDER BY p.key, d.number",
        )?;
        let depends_on = stmt
            .query_map([id], |r| {
                Ok(DependencyRef {
                    id: r.get(0)?,
                    display_id: r.get(1)?,
                    title: r.get(2)?,
                    status: parse_column(r, "status", TaskStatus::parse)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(TaskDetail { task, checklist, comments, links, depends_on })
    }

    // ---- Creating and editing ----------------------------------------------

    pub fn create_task(&self, actor: &Actor, input: TaskInput) -> ServiceResult<Task> {
        self.write(|tx| {
            let task = self.insert_task(tx, actor, &input)?;
            self.log_task(
                tx,
                actor,
                &task,
                "task.created",
                format!("Created {}: {}", task.display_id, task.title),
            )?;
            Ok(task)
        })
    }

    /// Checks and inserts a task inside the caller's transaction. The caller records it
    /// in the history, so that a task made from something else can say so.
    pub(super) fn insert_task(
        &self,
        tx: &Connection,
        actor: &Actor,
        input: &TaskInput,
    ) -> ServiceResult<Task> {
        let status = match input.status.as_deref() {
            None => TaskStatus::Backlog,
            Some(s) => input::one_of("status", s, TaskStatus::parse)?,
        };
        let title = input::required("title", "Title", &input.title)?;
        let priority = match input.priority.as_deref() {
            None => Priority::Medium,
            Some(p) => input::one_of("priority", p, Priority::parse)?,
        };
        let due_date =
            input::optional_date("dueDate", "Due date", input.due_date.as_deref())?.map(|d| d.to_string());
        self.check_agent_session(tx, actor)?;
        actor.require_project_read(&input.project_id)?;
        let project = load_project(tx, &input.project_id)?
            .ok_or_else(|| ServiceError::not_found("Project not found."))?;
        rules::check_create(actor, &project.id, project.status == ProjectStatus::Archived, status)?;
        check_refs(tx, &project.id, input.repository_id.as_deref(), input.milestone_id.as_deref())?;
        let number: i64 = tx.query_row(
            "UPDATE project SET next_task_number = next_task_number + 1 WHERE id = ?1
             RETURNING next_task_number - 1",
            [&project.id],
            |r| r.get(0),
        )?;
        let rank = rank::between(last_rank(tx, &project.id, status, None)?.as_deref(), None)?;
        let id = new_id();
        let now = self.now();
        tx.execute(
            "INSERT INTO task (id, project_id, repository_id, milestone_id, number, title, description,
                               acceptance_criteria, status, priority, due_date, rank, created_by_kind,
                               created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)",
            params![
                id,
                project.id,
                input.repository_id,
                input.milestone_id,
                number,
                title,
                input.description.as_deref().map_or("", str::trim),
                input.acceptance_criteria.as_deref().map_or("", str::trim),
                status.as_str(),
                priority.as_str(),
                due_date,
                rank,
                actor.kind().as_str(),
                now,
            ],
        )?;
        load_task(tx, &id)
    }

    /// Changes a task's details. With `expected_version`, refuses if someone changed it since.
    pub fn update_task(
        &self,
        actor: &Actor,
        id: &str,
        patch: TaskPatch,
        expected_version: Option<i64>,
    ) -> ServiceResult<Task> {
        self.write(|tx| {
            let mut task = visible_task(tx, actor, id)?;
            rules::check_edit(actor, &facts(tx, &task)?)?;
            if expected_version.is_some_and(|v| v != task.version) {
                return Err(ServiceError::conflict("This task was changed elsewhere. Reload it and try again."));
            }
            if let Some(title) = patch.title {
                task.title = input::required("title", "Title", &title)?;
            }
            if let Some(text) = patch.description {
                task.description = text.trim().to_owned();
            }
            if let Some(text) = patch.acceptance_criteria {
                task.acceptance_criteria = text.trim().to_owned();
            }
            if let Some(priority) = patch.priority {
                task.priority = input::one_of("priority", &priority, Priority::parse)?;
            }
            if let Some(date) = patch.due_date {
                task.due_date = input::optional_date("dueDate", "Due date", date.as_deref())?.map(|d| d.to_string());
            }
            if let Some(repository) = patch.repository_id {
                task.repository_id = repository;
            }
            if let Some(milestone) = patch.milestone_id {
                task.milestone_id = milestone;
            }
            check_refs(tx, &task.project_id, task.repository_id.as_deref(), task.milestone_id.as_deref())?;
            tx.execute(
                "UPDATE task SET title = ?2, description = ?3, acceptance_criteria = ?4, priority = ?5, due_date = ?6,
                        repository_id = ?7, milestone_id = ?8, version = version + 1, updated_at = ?9
                 WHERE id = ?1",
                params![
                    id,
                    task.title,
                    task.description,
                    task.acceptance_criteria,
                    task.priority.as_str(),
                    task.due_date,
                    task.repository_id,
                    task.milestone_id,
                    self.now(),
                ],
            )?;
            let task = load_task(tx, id)?;
            self.log_task(tx, actor, &task, "task.updated", format!("Edited {}", task.display_id))?;
            Ok(task)
        })
    }

    pub fn delete_task(&self, actor: &Actor, id: &str) -> ServiceResult<()> {
        self.write(|tx| {
            let task = visible_task(tx, actor, id)?;
            rules::check_edit(actor, &facts(tx, &task)?)?;
            tx.execute("DELETE FROM task WHERE id = ?1", [id])?;
            self.log_task(
                tx,
                actor,
                &task,
                "task.deleted",
                format!("Deleted {}: {}", task.display_id, task.title),
            )
        })
    }

    // ---- The board ---------------------------------------------------------

    /// Moves a task to a column and a position in it. This is the human's drag on the
    /// board; agents change status with [`Self::set_task_status`].
    pub fn move_task(&self, actor: &Actor, id: &str, placement: &TaskPlacement) -> ServiceResult<Task> {
        self.write(|tx| {
            let task = visible_task(tx, actor, id)?;
            let facts = facts(tx, &task)?;
            rules::check_edit(actor, &facts)?;
            let to = placement.status;
            if to != task.status {
                rules::check_status_change(actor, &facts, to)?;
            }
            let rank = placement_rank(tx, &task, placement)?;
            self.apply_status(tx, &task, to, &rank)?;
            if to != task.status {
                self.log_status_change(tx, actor, &task, to)?;
            }
            load_task(tx, id)
        })
    }

    /// Changes status without choosing a position: the task goes to the end of its new
    /// column. This is how an agent moves a task it holds between In Progress and In Review.
    pub fn set_task_status(&self, actor: &Actor, id: &str, to: TaskStatus) -> ServiceResult<Task> {
        self.write(|tx| {
            self.check_agent_session(tx, actor)?;
            let task = visible_task(tx, actor, id)?;
            rules::check_status_change(actor, &facts(tx, &task)?, to)?;
            let rank = rank::between(last_rank(tx, &task.project_id, to, Some(id))?.as_deref(), None)?;
            self.apply_status(tx, &task, to, &rank)?;
            self.log_status_change(tx, actor, &task, to)?;
            load_task(tx, id)
        })
    }

    /// Writes the new status and rank, with what entering and leaving a status implies.
    fn apply_status(&self, conn: &Connection, task: &Task, to: TaskStatus, rank: &str) -> ServiceResult<()> {
        let now = self.now();
        let from = task.status;
        let (completed_at, completed_by) = if to == TaskStatus::Done {
            (Some(task.completed_at.filter(|_| from == TaskStatus::Done).unwrap_or(now)), Some("human"))
        } else {
            (None, None)
        };
        let mut review_state = task.review_state;
        let mut reviewed_at = None::<i64>;
        let mut submitted_at = None::<i64>;
        if to != from {
            if to == TaskStatus::InReview {
                review_state = Some(ReviewState::Pending);
                submitted_at = Some(now);
            } else if from == TaskStatus::InReview && to == TaskStatus::Done {
                review_state = Some(ReviewState::Approved);
                reviewed_at = Some(now);
            } else if from == TaskStatus::InReview {
                review_state = None;
            }
        }
        conn.execute(
            "UPDATE task SET status = ?2, rank = ?3, completed_at = ?4, completed_by_kind = ?5, review_state = ?6,
                    review_note = CASE WHEN ?2 = 'in_review' AND status <> 'in_review' THEN NULL ELSE review_note END,
                    review_submitted_at = coalesce(?7, review_submitted_at),
                    reviewed_at = coalesce(?8, reviewed_at),
                    version = version + 1, updated_at = ?9
             WHERE id = ?1",
            params![
                task.id,
                to.as_str(),
                rank,
                completed_at,
                completed_by,
                review_state.map(ReviewState::as_str),
                submitted_at,
                reviewed_at,
                now,
            ],
        )?;
        Ok(())
    }

    fn log_status_change(
        &self,
        conn: &Connection,
        actor: &Actor,
        task: &Task,
        to: TaskStatus,
    ) -> ServiceResult<()> {
        let event_type = if to == TaskStatus::Done { "task.completed" } else { "task.status_changed" };
        let description = format!("{} moved from {} to {}", task.display_id, task.status.label(), to.label());
        self.log_task(conn, actor, task, event_type, description)
    }

    /// Sets or clears the blocked flag. Blocked is independent of status, so the task keeps
    /// its place. An agent may do this only for a task it holds.
    pub fn set_task_blocked(&self, actor: &Actor, id: &str, reason: Option<&str>) -> ServiceResult<Task> {
        self.write(|tx| {
            self.check_agent_session(tx, actor)?;
            let task = visible_task(tx, actor, id)?;
            rules::check_report(actor, &facts(tx, &task)?)?;
            let now = self.now();
            match reason {
                None => {
                    if !task.is_blocked {
                        return Ok(task);
                    }
                    tx.execute(
                        "UPDATE task SET is_blocked = 0, blocked_reason = NULL, blocked_at = NULL,
                                version = version + 1, updated_at = ?2
                         WHERE id = ?1",
                        params![id, now],
                    )?;
                    self.log_task(
                        tx,
                        actor,
                        &task,
                        "task.unblocked",
                        format!("{} is no longer blocked", task.display_id),
                    )?;
                }
                Some(text) => {
                    let reason = input::required("reason", "A reason", text)?;
                    tx.execute(
                        "UPDATE task SET is_blocked = 1, blocked_reason = ?2, blocked_at = ?3,
                                version = version + 1, updated_at = ?3
                         WHERE id = ?1",
                        params![id, reason, now],
                    )?;
                    if !actor.is_human() {
                        self.insert_comment(tx, actor, id, CommentKind::Blocker, &reason)?;
                    }
                    self.log_task(
                        tx,
                        actor,
                        &task,
                        "task.blocked",
                        format!("{} blocked: {reason}", task.display_id),
                    )?;
                }
            }
            load_task(tx, id)
        })
    }

    // ---- Assignment --------------------------------------------------------

    /// The human takes the task, including from an agent that holds it.
    pub fn assign_task_to_me(&self, actor: &Actor, id: &str) -> ServiceResult<Task> {
        self.write(|tx| {
            let task = visible_task(tx, actor, id)?;
            rules::check_edit(actor, &facts(tx, &task)?)?;
            if task.assignee == Some(TaskAssignee::Human) {
                return Ok(task);
            }
            let now = self.now();
            tx.execute("UPDATE agent_session SET task_id = NULL WHERE task_id = ?1", [id])?;
            tx.execute(
                "UPDATE task SET assignee_kind = 'human', assignee_session_id = NULL, claimed_at = ?2,
                        version = version + 1, updated_at = ?2
                 WHERE id = ?1",
                params![id, now],
            )?;
            let took = match &task.assignee {
                Some(TaskAssignee::Agent { agent_name, .. }) => format!(" (taken over from {agent_name})"),
                _ => String::new(),
            };
            self.log_task(
                tx,
                actor,
                &task,
                "task.assigned",
                format!("{} assigned to you{took}", task.display_id),
            )?;
            load_task(tx, id)
        })
    }

    /// An agent takes an unassigned task. At most one session can succeed: the decision is
    /// one conditional UPDATE, and a refusal explains which condition failed.
    pub fn claim_task(&self, actor: &Actor, id: &str) -> ServiceResult<Task> {
        self.write(|tx| {
            self.check_agent_session(tx, actor)?;
            let task = visible_task(tx, actor, id)?;
            rules::check_claim(actor, &facts(tx, &task)?)?;
            let session_id = actor.require_session()?;
            let claimed: Option<String> = tx
                .prepare(TASK_CLAIM_SQL)?
                .query_row(
                    named_params! { ":task_id": id, ":session_id": session_id, ":now": self.now() },
                    |r| r.get(0),
                )
                .optional()?;
            if claimed.is_none() {
                // The facts changed between the check and the update. Explain if possible.
                let now_task = load_task(tx, id)?;
                rules::check_claim(actor, &facts(tx, &now_task)?)?;
                return Err(ServiceError::conflict("Another session claimed this task first."));
            }
            tx.execute(
                "UPDATE agent_session SET task_id = ?2, last_seen_at = ?3 WHERE id = ?1",
                params![session_id, id, self.now()],
            )?;
            self.log_task(tx, actor, &task, "task.claimed", format!("Claimed {}", task.display_id))?;
            load_task(tx, id)
        })
    }

    /// Gives up the assignment. The human can release anyone's, which is how abandoned
    /// agent work is recovered.
    pub fn release_task(&self, actor: &Actor, id: &str) -> ServiceResult<Task> {
        self.write(|tx| {
            self.check_agent_session(tx, actor)?;
            let task = visible_task(tx, actor, id)?;
            rules::check_release(actor, &facts(tx, &task)?)?;
            tx.execute("UPDATE agent_session SET task_id = NULL WHERE task_id = ?1", [id])?;
            tx.execute(
                "UPDATE task SET assignee_kind = NULL, assignee_session_id = NULL, claimed_at = NULL,
                        version = version + 1, updated_at = ?2
                 WHERE id = ?1",
                params![id, self.now()],
            )?;
            let from = match &task.assignee {
                Some(TaskAssignee::Agent { agent_name, .. }) => agent_name.clone(),
                _ => "you".to_owned(),
            };
            self.log_task(
                tx,
                actor,
                &task,
                "task.released",
                format!("{} released from {from}", task.display_id),
            )?;
            load_task(tx, id)
        })
    }

    // ---- Review ------------------------------------------------------------

    /// An agent hands over a task it holds. This is a request for review, not completion.
    pub fn submit_for_review(&self, actor: &Actor, id: &str, summary: &str) -> ServiceResult<Task> {
        self.submit_for_review_with_focus(actor, id, summary, &[])
    }

    /// The same, with the files the agent asks the reviewer to look at closely and why.
    /// They replace any given at an earlier submission.
    pub fn submit_for_review_with_focus(
        &self,
        actor: &Actor,
        id: &str,
        summary: &str,
        focus: &[ReviewFocus],
    ) -> ServiceResult<Task> {
        let focus = check_focus(focus)?;
        self.write(|tx| {
            self.check_agent_session(tx, actor)?;
            let task = visible_task(tx, actor, id)?;
            rules::check_submit_for_review(actor, &facts(tx, &task)?)?;
            let summary = input::required("summary", "A summary of the work", summary)?;
            let rank = rank::between(
                last_rank(tx, &task.project_id, TaskStatus::InReview, Some(id))?.as_deref(),
                None,
            )?;
            self.apply_status(tx, &task, TaskStatus::InReview, &rank)?;
            tx.execute("UPDATE task SET review_summary = ?2 WHERE id = ?1", params![id, summary])?;
            tx.execute("DELETE FROM task_review_focus WHERE task_id = ?1", [id])?;
            for (order, item) in focus.iter().enumerate() {
                tx.execute(
                    "INSERT INTO task_review_focus (id, task_id, path, note, sort_order, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![new_id(), id, item.path, item.note, order as i64, self.now()],
                )?;
            }
            self.log_task(
                tx,
                actor,
                &task,
                "task.submitted_for_review",
                format!("{} submitted for review", task.display_id),
            )?;
            load_task(tx, id)
        })
    }

    /// The human approves (the task becomes Done) or sends it back with a note.
    pub fn decide_review(
        &self,
        actor: &Actor,
        id: &str,
        decision: ReviewDecision,
        note: Option<&str>,
    ) -> ServiceResult<Task> {
        self.write(|tx| {
            let task = visible_task(tx, actor, id)?;
            rules::check_review_decision(actor, &facts(tx, &task)?)?;
            let note = input::optional(note);
            let to = decision.resulting_status();
            if decision == ReviewDecision::RequestChanges {
                // Comments the person left on the changed lines since the task was submitted.
                let line_comments: u32 = tx.query_row(
                    "SELECT count(*) FROM task_comment c JOIN task_comment_anchor a ON a.comment_id = c.id
                     JOIN task t ON t.id = c.task_id
                     WHERE c.task_id = ?1 AND c.author_kind = 'human'
                       AND c.created_at >= coalesce(t.review_submitted_at, 0)",
                    [id],
                    |r| r.get(0),
                )?;
                rules::check_change_request(note.is_some(), line_comments)?;
            }
            let rank = rank::between(last_rank(tx, &task.project_id, to, Some(id))?.as_deref(), None)?;
            self.apply_status(tx, &task, to, &rank)?;
            let state = match decision {
                ReviewDecision::Approve => ReviewState::Approved,
                ReviewDecision::RequestChanges => ReviewState::ChangesRequested,
            };
            tx.execute(
                "UPDATE task SET review_state = ?2, review_note = ?3, reviewed_at = ?4 WHERE id = ?1",
                params![id, state.as_str(), note, self.now()],
            )?;
            if let Some(text) = &note {
                self.insert_comment(tx, actor, id, CommentKind::Review, text)?;
            }
            let (event_type, description) = match decision {
                ReviewDecision::Approve => ("task.approved", format!("You approved {}", task.display_id)),
                ReviewDecision::RequestChanges => {
                    ("task.changes_requested", format!("You requested changes on {}", task.display_id))
                }
            };
            self.log_task(tx, actor, &task, event_type, description)?;
            load_task(tx, id)
        })
    }

    // ---- Notes, checklist, dependencies, links -----------------------------

    /// A comment from the human, or a progress note from the agent holding the task.
    pub fn add_comment(&self, actor: &Actor, task_id: &str, body: &str) -> ServiceResult<TaskComment> {
        self.write(|tx| {
            self.check_agent_session(tx, actor)?;
            let task = visible_task(tx, actor, task_id)?;
            rules::check_report(actor, &facts(tx, &task)?)?;
            let body = input::required("body", "Comment", body)?;
            let kind = if actor.is_human() { CommentKind::Comment } else { CommentKind::Progress };
            let comment = self.insert_comment(tx, actor, task_id, kind, &body)?;
            if !actor.is_human() {
                self.log_task(
                    tx,
                    actor,
                    &task,
                    "task.progress",
                    format!("Progress on {}: {body}", task.display_id),
                )?;
            }
            Ok(comment)
        })
    }

    pub(super) fn insert_comment(
        &self,
        conn: &Connection,
        actor: &Actor,
        task_id: &str,
        kind: CommentKind,
        body: &str,
    ) -> ServiceResult<TaskComment> {
        let author_kind = match actor.kind() {
            ActorKind::Integration => ActorKind::System,
            other => other,
        };
        let comment = TaskComment {
            id: new_id(),
            task_id: task_id.to_owned(),
            kind,
            author_kind,
            author_label: self.actor_label(conn, actor)?,
            body: body.to_owned(),
            created_at: self.now(),
            anchor: None,
        };
        conn.execute(
            "INSERT INTO task_comment (id, task_id, kind, author_kind, author_session_id, author_label, body, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                comment.id,
                comment.task_id,
                kind.as_str(),
                author_kind.as_str(),
                actor.session_id(),
                comment.author_label,
                comment.body,
                comment.created_at,
            ],
        )?;
        Ok(comment)
    }

    pub fn add_checklist_item(
        &self,
        actor: &Actor,
        task_id: &str,
        text: &str,
    ) -> ServiceResult<ChecklistItem> {
        self.write(|tx| {
            let task = visible_task(tx, actor, task_id)?;
            rules::check_edit(actor, &facts(tx, &task)?)?;
            let text = input::required("text", "Checklist text", text)?;
            let order: i64 = tx.query_row(
                "SELECT coalesce(max(sort_order), -1) + 1 FROM task_checklist_item WHERE task_id = ?1",
                [task_id],
                |r| r.get(0),
            )?;
            let id = new_id();
            let now = self.now();
            tx.execute(
                "INSERT INTO task_checklist_item (id, task_id, text, sort_order, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
                params![id, task_id, text, order, now],
            )?;
            Ok(ChecklistItem { id, task_id: task_id.to_owned(), text, is_done: false })
        })
    }

    pub fn set_checklist_item_done(
        &self,
        actor: &Actor,
        id: &str,
        done: bool,
    ) -> ServiceResult<ChecklistItem> {
        self.write(|tx| {
            let task_id = checklist_task(tx, id)?;
            let task = visible_task(tx, actor, &task_id)?;
            rules::check_edit(actor, &facts(tx, &task)?)?;
            tx.execute(
                "UPDATE task_checklist_item SET is_done = ?2, updated_at = ?3 WHERE id = ?1",
                params![id, done, self.now()],
            )?;
            Ok(tx.query_row("SELECT * FROM task_checklist_item WHERE id = ?1", [id], checklist_from_row)?)
        })
    }

    pub fn remove_checklist_item(&self, actor: &Actor, id: &str) -> ServiceResult<()> {
        self.write(|tx| {
            let task_id = checklist_task(tx, id)?;
            let task = visible_task(tx, actor, &task_id)?;
            rules::check_edit(actor, &facts(tx, &task)?)?;
            tx.execute("DELETE FROM task_checklist_item WHERE id = ?1", [id])?;
            Ok(())
        })
    }

    /// `task_id` cannot start until `depends_on_task_id` is done. A cycle is refused.
    pub fn add_dependency(
        &self,
        actor: &Actor,
        task_id: &str,
        depends_on_task_id: &str,
    ) -> ServiceResult<()> {
        self.write(|tx| {
            let task = visible_task(tx, actor, task_id)?;
            let other = visible_task(tx, actor, depends_on_task_id)?;
            rules::check_edit(actor, &facts(tx, &task)?)?;
            if task_id == depends_on_task_id {
                return Err(ServiceError::InvalidInput {
                    field: "dependsOnTaskId",
                    reason: "A task cannot depend on itself.".into(),
                });
            }
            // A cycle exists if `other` already depends, directly or not, on `task`.
            let cycle: bool = tx.query_row(
                "WITH RECURSIVE reach(id) AS (
                   SELECT ?1
                   UNION
                   SELECT d.depends_on_task_id FROM task_dependency d JOIN reach r ON d.task_id = r.id
                 )
                 SELECT EXISTS (SELECT 1 FROM reach WHERE id = ?2)",
                params![depends_on_task_id, task_id],
                |r| r.get(0),
            )?;
            if cycle {
                return Err(ServiceError::InvalidInput {
                    field: "dependsOnTaskId",
                    reason: format!("{} already depends on {}.", other.display_id, task.display_id),
                });
            }
            tx.execute(
                "INSERT INTO task_dependency (task_id, depends_on_task_id, created_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT DO NOTHING",
                params![task_id, depends_on_task_id, self.now()],
            )?;
            Ok(())
        })
    }

    pub fn remove_dependency(
        &self,
        actor: &Actor,
        task_id: &str,
        depends_on_task_id: &str,
    ) -> ServiceResult<()> {
        self.write(|tx| {
            let task = visible_task(tx, actor, task_id)?;
            rules::check_edit(actor, &facts(tx, &task)?)?;
            tx.execute(
                "DELETE FROM task_dependency WHERE task_id = ?1 AND depends_on_task_id = ?2",
                params![task_id, depends_on_task_id],
            )?;
            Ok(())
        })
    }

    pub fn link_commit(
        &self,
        actor: &Actor,
        task_id: &str,
        sha: &str,
        title: &str,
    ) -> ServiceResult<TaskLink> {
        let sha = input::commit_sha(sha)?;
        self.add_link(actor, task_id, LinkKind::Commit, Some(sha), None, title)
    }

    pub fn link_pull_request(
        &self,
        actor: &Actor,
        task_id: &str,
        url: &str,
        title: &str,
    ) -> ServiceResult<TaskLink> {
        let url = input::web_url("url", url)?;
        self.add_link(actor, task_id, LinkKind::PullRequest, None, Some(url), title)
    }

    fn add_link(
        &self,
        actor: &Actor,
        task_id: &str,
        kind: LinkKind,
        commit_sha: Option<String>,
        url: Option<String>,
        title: &str,
    ) -> ServiceResult<TaskLink> {
        self.write(|tx| {
            self.check_agent_session(tx, actor)?;
            let task = visible_task(tx, actor, task_id)?;
            rules::check_report(actor, &facts(tx, &task)?)?;
            let exists: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM task_link WHERE task_id = ?1 AND kind = ?2
                                AND coalesce(commit_sha, '') = coalesce(?3, '') AND coalesce(url, '') = coalesce(?4, ''))",
                params![task_id, kind.as_str(), commit_sha, url],
                |r| r.get(0),
            )?;
            if exists {
                return Err(ServiceError::conflict("That link is already on this task."));
            }
            let link = TaskLink {
                id: new_id(),
                task_id: task_id.to_owned(),
                kind,
                commit_sha,
                url,
                title: title.trim().to_owned(),
                added_by: actor.kind(),
                created_at: self.now(),
            };
            tx.execute(
                "INSERT INTO task_link (id, task_id, kind, commit_sha, url, title, added_by_kind, added_by_session_id,
                                        created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    link.id,
                    link.task_id,
                    kind.as_str(),
                    link.commit_sha,
                    link.url,
                    link.title,
                    link.added_by.as_str(),
                    actor.session_id(),
                    link.created_at,
                ],
            )?;
            if !actor.is_human() {
                let what = match kind {
                    LinkKind::Commit => format!("commit {}", link.commit_sha.as_deref().unwrap_or_default()),
                    LinkKind::PullRequest => "a pull request".to_owned(),
                };
                self.log_task(tx, actor, &task, "task.linked", format!("Linked {what} to {}", task.display_id))?;
            }
            Ok(link)
        })
    }

    pub fn remove_link(&self, actor: &Actor, id: &str) -> ServiceResult<()> {
        self.write(|tx| {
            let task_id: String = tx
                .query_row("SELECT task_id FROM task_link WHERE id = ?1", [id], |r| r.get(0))
                .optional()?
                .ok_or_else(|| ServiceError::not_found("Link not found."))?;
            let task = visible_task(tx, actor, &task_id)?;
            rules::check_edit(actor, &facts(tx, &task)?)?;
            tx.execute("DELETE FROM task_link WHERE id = ?1", [id])?;
            Ok(())
        })
    }

    pub(super) fn log_task(
        &self,
        conn: &Connection,
        actor: &Actor,
        task: &Task,
        event_type: &str,
        description: String,
    ) -> ServiceResult<()> {
        self.log(
            conn,
            actor,
            Event {
                event_type,
                project_id: Some(&task.project_id),
                entity: Some(("task", &task.id)),
                description,
            },
        )
    }
}

// ---- Helpers ---------------------------------------------------------------

/// The task, if the actor may see it. Out of reach reads the same as missing.
pub(super) fn visible_task(conn: &Connection, actor: &Actor, id: &str) -> ServiceResult<Task> {
    let task = conn
        .query_row(&format!("{TASK_SELECT} WHERE t.id = ?1"), [id], task_from_row)
        .optional()?
        .filter(|t| actor.can_see_project(&t.project_id));
    task.ok_or_else(|| ServiceError::not_found("Task not found."))
}

fn load_task(conn: &Connection, id: &str) -> ServiceResult<Task> {
    conn.query_row(&format!("{TASK_SELECT} WHERE t.id = ?1"), [id], task_from_row)
        .optional()?
        .ok_or_else(|| ServiceError::not_found("Task not found."))
}

/// What the lifecycle rules need to know about a task.
pub(super) fn facts(conn: &Connection, task: &Task) -> ServiceResult<TaskFacts> {
    let unmet: u32 = conn.query_row(
        "SELECT count(*) FROM task_dependency d JOIN task dep ON dep.id = d.depends_on_task_id
         WHERE d.task_id = ?1 AND dep.status <> 'done'",
        [&task.id],
        |r| r.get(0),
    )?;
    Ok(TaskFacts {
        project_id: task.project_id.clone(),
        status: task.status,
        assignee: task.assignee.as_ref().map(|a| match a {
            TaskAssignee::Human => Assignee::Human,
            TaskAssignee::Agent { session_id, .. } => Assignee::AgentSession(session_id.clone()),
        }),
        is_blocked: task.is_blocked,
        unmet_dependencies: unmet,
    })
}

fn check_refs(
    conn: &Connection,
    project_id: &str,
    repository_id: Option<&str>,
    milestone_id: Option<&str>,
) -> ServiceResult<()> {
    if let Some(id) = repository_id {
        let ok: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM repository WHERE id = ?1 AND project_id = ?2)",
            params![id, project_id],
            |r| r.get(0),
        )?;
        if !ok {
            return Err(ServiceError::InvalidInput {
                field: "repositoryId",
                reason: "That repository does not belong to this project.".into(),
            });
        }
    }
    if let Some(id) = milestone_id {
        let ok: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM milestone WHERE id = ?1 AND project_id = ?2)",
            params![id, project_id],
            |r| r.get(0),
        )?;
        if !ok {
            return Err(ServiceError::InvalidInput {
                field: "milestoneId",
                reason: "That milestone does not belong to this project.".into(),
            });
        }
    }
    Ok(())
}

/// The highest rank in a project's column, ignoring `except`.
fn last_rank(
    conn: &Connection,
    project_id: &str,
    status: TaskStatus,
    except: Option<&str>,
) -> ServiceResult<Option<String>> {
    Ok(conn.query_row(
        "SELECT max(rank) FROM task WHERE project_id = ?1 AND status = ?2 AND id IS NOT ?3",
        params![project_id, status.as_str(), except],
        |r| r.get(0),
    )?)
}

/// The rank for a drop between two neighbours. The view may be out of date, so a
/// neighbour that has moved away is ignored and the gap is measured against what is
/// there now.
fn placement_rank(conn: &Connection, task: &Task, placement: &TaskPlacement) -> ServiceResult<String> {
    let to = placement.status;
    let neighbour = |id: Option<&str>| -> ServiceResult<Option<String>> {
        let Some(id) = id.filter(|n| *n != task.id) else { return Ok(None) };
        Ok(conn
            .query_row(
                "SELECT rank FROM task WHERE id = ?1 AND project_id = ?2 AND status = ?3",
                params![id, task.project_id, to.as_str()],
                |r| r.get(0),
            )
            .optional()?)
    };
    let above = neighbour(placement.above_task_id.as_deref())?;
    let below = neighbour(placement.below_task_id.as_deref())?;
    let next_after = |rank: &str| -> ServiceResult<Option<String>> {
        Ok(conn.query_row(
            "SELECT min(rank) FROM task WHERE project_id = ?1 AND status = ?2 AND id <> ?3 AND rank > ?4",
            params![task.project_id, to.as_str(), task.id, rank],
            |r| r.get(0),
        )?)
    };
    let previous_before = |rank: &str| -> ServiceResult<Option<String>> {
        Ok(conn.query_row(
            "SELECT max(rank) FROM task WHERE project_id = ?1 AND status = ?2 AND id <> ?3 AND rank < ?4",
            params![task.project_id, to.as_str(), task.id, rank],
            |r| r.get(0),
        )?)
    };
    // "Directly below `above`" wins: when the two neighbours are still adjacent the gap
    // after `above` is the gap before `below`, and when they are not it is still right.
    let key = match (above, below) {
        (Some(a), _) => rank::between(Some(&a), next_after(&a)?.as_deref())?,
        (None, Some(b)) => rank::between(previous_before(&b)?.as_deref(), Some(&b))?,
        (None, None) => {
            rank::between(last_rank(conn, &task.project_id, to, Some(&task.id))?.as_deref(), None)?
        }
    };
    Ok(key)
}

fn checklist_task(conn: &Connection, item_id: &str) -> ServiceResult<String> {
    conn.query_row("SELECT task_id FROM task_checklist_item WHERE id = ?1", [item_id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| ServiceError::not_found("Checklist item not found."))
}

// ---- Rows ------------------------------------------------------------------

pub(super) fn task_from_row(row: &Row<'_>) -> rusqlite::Result<Task> {
    let key: String = row.get("project_key")?;
    let number: i64 = row.get("number")?;
    let assignee = match row.get::<_, Option<String>>("assignee_kind")?.as_deref() {
        None => None,
        Some("human") => Some(TaskAssignee::Human),
        Some(_) => Some(TaskAssignee::Agent {
            session_id: row.get("assignee_session_id")?,
            agent_name: row
                .get::<_, Option<String>>("agent_name")?
                .unwrap_or_else(|| "Unknown agent".to_owned()),
        }),
    };
    let review_state = match row.get::<_, Option<String>>("review_state")? {
        None => None,
        Some(_) => Some(parse_column(row, "review_state", ReviewState::parse)?),
    };
    Ok(Task {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        display_id: format!("{key}-{number}"),
        number,
        repository_id: row.get("repository_id")?,
        milestone_id: row.get("milestone_id")?,
        title: row.get("title")?,
        description: row.get("description")?,
        acceptance_criteria: row.get("acceptance_criteria")?,
        status: parse_column(row, "status", TaskStatus::parse)?,
        priority: parse_column(row, "priority", Priority::parse)?,
        due_date: row.get("due_date")?,
        rank: row.get("rank")?,
        assignee,
        is_blocked: row.get("is_blocked")?,
        blocked_reason: row.get("blocked_reason")?,
        review_state,
        review_summary: row.get("review_summary")?,
        review_note: row.get("review_note")?,
        completed_at: row.get("completed_at")?,
        created_by: parse_column(row, "created_by_kind", ActorKind::parse)?,
        version: row.get("version")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

/// At most this many files to look at closely, each with a note of at most 1,000 characters.
const MAX_FOCUS: usize = 50;

/// The files an agent asks the reviewer to look at, as repository-relative paths.
fn check_focus(focus: &[ReviewFocus]) -> ServiceResult<Vec<ReviewFocus>> {
    if focus.len() > MAX_FOCUS {
        return Err(ServiceError::InvalidInput {
            field: "look_closely",
            reason: format!("Name at most {MAX_FOCUS} files to look at closely."),
        });
    }
    let mut checked: Vec<ReviewFocus> = Vec::new();
    for item in focus {
        let segments =
            crate::domain::scope::normalize(&item.path).map_err(|_| ServiceError::InvalidInput {
                field: "look_closely",
                reason: format!("\"{}\" is not a path inside the repository.", item.path.trim()),
            })?;
        if segments.is_empty() || segments.join("/").len() > 1024 {
            return Err(ServiceError::InvalidInput {
                field: "look_closely",
                reason: "Name a file or folder for each thing to look at closely.".into(),
            });
        }
        let note = item.note.trim();
        if note.chars().count() > 1000 {
            return Err(ServiceError::InvalidInput {
                field: "look_closely",
                reason: "Keep each note to 1,000 characters.".into(),
            });
        }
        let path = segments.join("/");
        if !checked.iter().any(|c| c.path == path) {
            checked.push(ReviewFocus { path, note: note.to_owned() });
        }
    }
    Ok(checked)
}

fn checklist_from_row(row: &Row<'_>) -> rusqlite::Result<ChecklistItem> {
    Ok(ChecklistItem {
        id: row.get("id")?,
        task_id: row.get("task_id")?,
        text: row.get("text")?,
        is_done: row.get("is_done")?,
    })
}

/// The columns `comment_from_row` reads, with the comment's anchor when it has one.
pub(super) const COMMENT_SELECT: &str = "SELECT c.*, a.repository_id AS anchor_repository_id,
            a.commit_sha AS anchor_commit_sha, a.path AS anchor_path, a.side AS anchor_side,
            a.line_start AS anchor_line_start, a.line_end AS anchor_line_end
     FROM task_comment c LEFT JOIN task_comment_anchor a ON a.comment_id = c.id";

pub(super) fn comment_from_row(row: &Row<'_>) -> rusqlite::Result<TaskComment> {
    let anchor = match row.get::<_, Option<String>>("anchor_commit_sha").unwrap_or(None) {
        None => None,
        Some(commit_sha) => Some(CommentAnchor {
            repository_id: row.get("anchor_repository_id")?,
            commit_sha,
            path: row.get("anchor_path")?,
            side: parse_column(row, "anchor_side", LineSide::parse)?,
            line_start: row.get("anchor_line_start")?,
            line_end: row.get("anchor_line_end")?,
        }),
    };
    Ok(TaskComment {
        id: row.get("id")?,
        task_id: row.get("task_id")?,
        kind: parse_column(row, "kind", CommentKind::parse)?,
        author_kind: parse_column(row, "author_kind", ActorKind::parse)?,
        author_label: row.get("author_label")?,
        body: row.get("body")?,
        created_at: row.get("created_at")?,
        anchor,
    })
}

pub(super) fn link_from_row(row: &Row<'_>) -> rusqlite::Result<TaskLink> {
    Ok(TaskLink {
        id: row.get("id")?,
        task_id: row.get("task_id")?,
        kind: parse_column(row, "kind", |k| match k {
            "commit" => Some(LinkKind::Commit),
            "pull_request" => Some(LinkKind::PullRequest),
            _ => None,
        })?,
        commit_sha: row.get("commit_sha")?,
        url: row.get("url")?,
        title: row.get("title")?,
        added_by: parse_column(row, "added_by_kind", ActorKind::parse)?,
        created_at: row.get("created_at")?,
    })
}
