//! Task lifecycle rules.
//!
//! The central rule: an agent can take a task as far as `InReview`. Only the human can
//! complete it. An agent saying its work is finished is a request for review, not proof.

use super::actor::Actor;
use super::error::RuleViolation;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskStatus {
    Backlog,
    Todo,
    InProgress,
    InReview,
    Done,
}

impl TaskStatus {
    /// Board column order.
    pub const ALL: [TaskStatus; 5] =
        [Self::Backlog, Self::Todo, Self::InProgress, Self::InReview, Self::Done];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Backlog => "backlog",
            Self::Todo => "todo",
            Self::InProgress => "in_progress",
            Self::InReview => "in_review",
            Self::Done => "done",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.as_str() == text)
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Backlog => "Backlog",
            Self::Todo => "To Do",
            Self::InProgress => "In Progress",
            Self::InReview => "In Review",
            Self::Done => "Done",
        }
    }

    pub fn is_open(self) -> bool {
        self != Self::Done
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Priority {
    Low,
    Medium,
    High,
    Urgent,
}

impl Priority {
    pub const ALL: [Priority; 4] = [Self::Low, Self::Medium, Self::High, Self::Urgent];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Low => "low",
            Self::Medium => "medium",
            Self::High => "high",
            Self::Urgent => "urgent",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|p| p.as_str() == text)
    }
}

/// Who a task is assigned to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Assignee {
    Human,
    AgentSession(String),
}

/// The facts about a task that the lifecycle rules need.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TaskFacts {
    pub project_id: String,
    pub status: TaskStatus,
    pub assignee: Option<Assignee>,
    pub is_blocked: bool,
    /// Number of tasks this one depends on that are not yet done.
    pub unmet_dependencies: u32,
}

impl TaskFacts {
    fn is_assigned_to(&self, session_id: &str) -> bool {
        matches!(&self.assignee, Some(Assignee::AgentSession(id)) if id == session_id)
    }
}

/// Requires that an agent caller holds the task. Humans always pass.
fn require_holder(actor: &Actor, task: &TaskFacts, operation: &str) -> Result<(), RuleViolation> {
    match actor {
        Actor::Human => Ok(()),
        Actor::Agent(_) => {
            let session = actor.require_session()?;
            if task.is_assigned_to(session) {
                Ok(())
            } else {
                Err(RuleViolation::forbidden(format!(
                    "{operation} is only allowed for the session that has claimed the task"
                )))
            }
        }
        Actor::Integration { .. } | Actor::System => {
            Err(RuleViolation::forbidden(format!("{operation} is not available to this actor")))
        }
    }
}

/// May `actor` move the task from its current status to `to`?
pub fn check_status_change(actor: &Actor, task: &TaskFacts, to: TaskStatus) -> Result<(), RuleViolation> {
    actor.require_project_write(&task.project_id)?;
    if task.status == to {
        return Err(RuleViolation::invalid_state(format!("task is already {}", to.label())));
    }
    match actor {
        // The human can put a task anywhere, including reopening a finished one.
        Actor::Human => Ok(()),
        Actor::Agent(_) => {
            if to == TaskStatus::Done {
                return Err(RuleViolation::forbidden(
                    "agents cannot mark a task Done; submit it for review and a human will decide",
                ));
            }
            if task.status == TaskStatus::Done {
                return Err(RuleViolation::forbidden("only a human can reopen a completed task"));
            }
            require_holder(actor, task, "changing the status")?;
            match to {
                TaskStatus::InProgress | TaskStatus::InReview => Ok(()),
                TaskStatus::Backlog | TaskStatus::Todo => Err(RuleViolation::invalid_state(
                    "to stop working on a task, release it instead of moving it back",
                )),
                TaskStatus::Done => unreachable!("handled above"),
            }
        }
        Actor::Integration { .. } | Actor::System => {
            Err(RuleViolation::forbidden("only humans and agents change task status"))
        }
    }
}

/// Why a claim would be refused, most specific reason first. Mirrors the conditions of
/// `persistence/sql/task_claim.sql`; that statement is what actually decides a race, and
/// this function exists to explain a refusal.
/// Could a session claim this task now? Unassigned, not blocked, not in review or done,
/// and every task it depends on done. Used to list available work; claiming checks the same
/// conditions in [`check_claim`] and again in its conditional UPDATE.
pub fn is_claimable(task: &TaskFacts) -> bool {
    task.assignee.is_none()
        && !task.is_blocked
        && matches!(task.status, TaskStatus::Backlog | TaskStatus::Todo | TaskStatus::InProgress)
        && task.unmet_dependencies == 0
}

pub fn check_claim(actor: &Actor, task: &TaskFacts) -> Result<(), RuleViolation> {
    actor.require_project_write(&task.project_id)?;
    actor.require_session()?;
    if task.assignee.is_some() {
        return Err(RuleViolation::invalid_state("task is already assigned"));
    }
    if task.is_blocked {
        return Err(RuleViolation::invalid_state("task is blocked"));
    }
    if !matches!(task.status, TaskStatus::Backlog | TaskStatus::Todo | TaskStatus::InProgress) {
        return Err(RuleViolation::invalid_state(format!(
            "a task that is {} cannot be claimed",
            task.status.label()
        )));
    }
    if task.unmet_dependencies > 0 {
        return Err(RuleViolation::invalid_state(format!(
            "task depends on {} unfinished task(s)",
            task.unmet_dependencies
        )));
    }
    Ok(())
}

/// May `actor` give up the task's assignment? The human can release any assignment,
/// which is how abandoned agent work is recovered.
pub fn check_release(actor: &Actor, task: &TaskFacts) -> Result<(), RuleViolation> {
    actor.require_project_write(&task.project_id)?;
    if task.assignee.is_none() {
        return Err(RuleViolation::invalid_state("task is not assigned"));
    }
    match actor {
        Actor::Human | Actor::System => Ok(()),
        _ => require_holder(actor, task, "releasing the task"),
    }
}

/// May `actor` report progress, a blocker, or link a commit on this task?
pub fn check_report(actor: &Actor, task: &TaskFacts) -> Result<(), RuleViolation> {
    actor.require_project_write(&task.project_id)?;
    if actor.is_human() {
        return Ok(());
    }
    if task.status == TaskStatus::Done {
        return Err(RuleViolation::invalid_state("task is already Done"));
    }
    require_holder(actor, task, "reporting on the task")
}

/// May `actor` submit the task for human review?
pub fn check_submit_for_review(actor: &Actor, task: &TaskFacts) -> Result<(), RuleViolation> {
    actor.require_project_write(&task.project_id)?;
    require_holder(actor, task, "submitting for review")?;
    match task.status {
        TaskStatus::InProgress => Ok(()),
        TaskStatus::InReview => Err(RuleViolation::invalid_state("task is already In Review")),
        other => Err(RuleViolation::invalid_state(format!(
            "only a task that is In Progress can be submitted for review; this one is {}",
            other.label()
        ))),
    }
}

/// May `actor` create a task in `status` in this project?
///
/// The human may start a task in Backlog, To Do or In Progress. An agent may add work to
/// Backlog or To Do and must then claim it like any other task.
pub fn check_create(
    actor: &Actor,
    project_id: &str,
    project_archived: bool,
    status: TaskStatus,
) -> Result<(), RuleViolation> {
    actor.require_project_write(project_id)?;
    if project_archived {
        return Err(RuleViolation::invalid_state("Restore the project before adding tasks to it."));
    }
    let allowed: &[TaskStatus] = match actor {
        Actor::Human => &[TaskStatus::Backlog, TaskStatus::Todo, TaskStatus::InProgress],
        Actor::Agent(_) => &[TaskStatus::Backlog, TaskStatus::Todo],
        Actor::Integration { .. } | Actor::System => {
            return Err(RuleViolation::forbidden("creating tasks is not available to this actor"));
        }
    };
    if allowed.contains(&status) {
        Ok(())
    } else {
        Err(RuleViolation::invalid_input("status", format!("A new task cannot start in {}.", status.label())))
    }
}

/// Editing a task's details, reordering it, assigning it to oneself, changing its
/// checklist or dependencies, or deleting it. These are the human's board operations.
pub fn check_edit(actor: &Actor, task: &TaskFacts) -> Result<(), RuleViolation> {
    actor.require_project_write(&task.project_id)?;
    actor.require_human("editing a task")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewDecision {
    /// Accept the work. The task becomes Done.
    Approve,
    /// Send it back. The task returns to In Progress and keeps its assignee.
    RequestChanges,
}

impl ReviewDecision {
    pub fn resulting_status(self) -> TaskStatus {
        match self {
            Self::Approve => TaskStatus::Done,
            Self::RequestChanges => TaskStatus::InProgress,
        }
    }
}

/// Only the human decides a review, and only for a task that is In Review.
pub fn check_review_decision(actor: &Actor, task: &TaskFacts) -> Result<(), RuleViolation> {
    actor.require_human("deciding a review")?;
    if task.status != TaskStatus::InReview {
        return Err(RuleViolation::invalid_state(format!("task is {}, not In Review", task.status.label())));
    }
    Ok(())
}

/// May `actor` mark files of the task's changes as looked at? It is the reviewer's own
/// record, so only the human keeps it.
pub fn check_mark_viewed(actor: &Actor, task: &TaskFacts) -> Result<(), RuleViolation> {
    actor.require_project_write(&task.project_id)?;
    actor.require_human("marking files as looked at")
}

/// Sending work back needs something to act on: a note, or comments left on the changed
/// lines since the task was submitted.
pub fn check_change_request(
    note_given: bool,
    line_comments_since_submission: u32,
) -> Result<(), RuleViolation> {
    if note_given || line_comments_since_submission > 0 {
        Ok(())
    } else {
        Err(RuleViolation::invalid_input(
            "note",
            "Say what needs to change, here or on the lines that need it.",
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::super::actor::test_support::{agent, standard_agent};
    use super::super::actor::{AgentAccess, ProjectScope};
    use super::*;

    fn task(status: TaskStatus, assignee: Option<Assignee>) -> TaskFacts {
        TaskFacts { project_id: "p1".into(), status, assignee, is_blocked: false, unmet_dependencies: 0 }
    }

    fn held_by(session: &str, status: TaskStatus) -> TaskFacts {
        task(status, Some(Assignee::AgentSession(session.into())))
    }

    #[test]
    fn status_names_round_trip() {
        for status in TaskStatus::ALL {
            assert_eq!(TaskStatus::parse(status.as_str()), Some(status));
        }
        for priority in Priority::ALL {
            assert_eq!(Priority::parse(priority.as_str()), Some(priority));
        }
        assert_eq!(TaskStatus::parse("cancelled"), None);
        assert!(Priority::Urgent > Priority::High);
    }

    #[test]
    fn an_agent_can_never_mark_a_task_done() {
        let me = standard_agent("s1");
        for from in [TaskStatus::Backlog, TaskStatus::Todo, TaskStatus::InProgress, TaskStatus::InReview] {
            let err = check_status_change(&me, &held_by("s1", from), TaskStatus::Done).unwrap_err();
            assert_eq!(err.code(), "forbidden", "from {from:?}");
        }
    }

    #[test]
    fn an_agent_cannot_reopen_a_completed_task() {
        let me = standard_agent("s1");
        let done = held_by("s1", TaskStatus::Done);
        assert!(check_status_change(&me, &done, TaskStatus::InProgress).is_err());
        assert!(check_report(&me, &done).is_err());
    }

    #[test]
    fn the_human_can_move_a_task_anywhere() {
        for from in TaskStatus::ALL {
            for to in TaskStatus::ALL {
                let result = check_status_change(&Actor::Human, &task(from, None), to);
                assert_eq!(result.is_ok(), from != to, "{from:?} -> {to:?}");
            }
        }
    }

    #[test]
    fn an_agent_can_only_move_a_task_it_holds() {
        let me = standard_agent("s1");
        assert!(
            check_status_change(&me, &held_by("s1", TaskStatus::InProgress), TaskStatus::InReview).is_ok()
        );
        assert!(
            check_status_change(&me, &held_by("s1", TaskStatus::InReview), TaskStatus::InProgress).is_ok()
        );
        assert!(
            check_status_change(&me, &held_by("s2", TaskStatus::InProgress), TaskStatus::InReview).is_err()
        );
        assert!(check_status_change(&me, &task(TaskStatus::InProgress, None), TaskStatus::InReview).is_err());
        assert!(check_status_change(
            &me,
            &task(TaskStatus::InProgress, Some(Assignee::Human)),
            TaskStatus::InReview
        )
        .is_err());
        // Moving backwards is a release, not a status change.
        assert!(check_status_change(&me, &held_by("s1", TaskStatus::InProgress), TaskStatus::Todo).is_err());
    }

    #[test]
    fn read_only_and_out_of_scope_agents_cannot_change_tasks() {
        let reader = agent(Some("s1"), AgentAccess::ReadOnly, ProjectScope::All);
        let outsider = agent(Some("s1"), AgentAccess::Standard, ProjectScope::only(["other"]));
        let mine = held_by("s1", TaskStatus::InProgress);
        for actor in [&reader, &outsider] {
            assert!(check_status_change(actor, &mine, TaskStatus::InReview).is_err());
            assert!(check_claim(actor, &task(TaskStatus::Todo, None)).is_err());
            assert!(check_report(actor, &mine).is_err());
            assert!(check_submit_for_review(actor, &mine).is_err());
            assert!(check_release(actor, &mine).is_err());
        }
    }

    #[test]
    fn claims_are_refused_with_a_specific_reason() {
        let me = standard_agent("s1");
        assert!(check_claim(&me, &task(TaskStatus::Todo, None)).is_ok());
        assert!(check_claim(&me, &task(TaskStatus::Backlog, None)).is_ok());

        let taken = held_by("s2", TaskStatus::InProgress);
        assert!(check_claim(&me, &taken).unwrap_err().to_string().contains("already assigned"));

        let mut blocked = task(TaskStatus::Todo, None);
        blocked.is_blocked = true;
        assert!(check_claim(&me, &blocked).unwrap_err().to_string().contains("blocked"));

        let mut gated = task(TaskStatus::Todo, None);
        gated.unmet_dependencies = 2;
        assert!(check_claim(&me, &gated).unwrap_err().to_string().contains("2 unfinished"));

        assert!(check_claim(&me, &task(TaskStatus::InReview, None)).is_err());
        assert!(check_claim(&me, &task(TaskStatus::Done, None)).is_err());

        let unregistered = agent(None, AgentAccess::Standard, ProjectScope::All);
        assert_eq!(
            check_claim(&unregistered, &task(TaskStatus::Todo, None)).unwrap_err().code(),
            "invalid_state"
        );
    }

    #[test]
    fn the_human_can_release_any_assignment() {
        let abandoned = held_by("gone", TaskStatus::InProgress);
        assert!(check_release(&Actor::Human, &abandoned).is_ok());
        assert!(check_release(&Actor::System, &abandoned).is_ok());
        assert!(check_release(&standard_agent("s1"), &abandoned).is_err());
        assert!(check_release(&standard_agent("gone"), &abandoned).is_ok());
        assert!(check_release(&Actor::Human, &task(TaskStatus::Todo, None)).is_err());
    }

    #[test]
    fn only_in_progress_work_can_be_submitted() {
        let me = standard_agent("s1");
        assert!(check_submit_for_review(&me, &held_by("s1", TaskStatus::InProgress)).is_ok());
        assert!(check_submit_for_review(&me, &held_by("s1", TaskStatus::InReview)).is_err());
        assert!(check_submit_for_review(&me, &held_by("s1", TaskStatus::Todo)).is_err());
        assert!(check_submit_for_review(&me, &held_by("s2", TaskStatus::InProgress)).is_err());
    }

    #[test]
    fn agents_add_tasks_to_backlog_or_to_do_only() {
        let me = standard_agent("s1");
        assert!(check_create(&me, "p1", false, TaskStatus::Todo).is_ok());
        assert!(check_create(&me, "p1", false, TaskStatus::Backlog).is_ok());
        assert_eq!(
            check_create(&me, "p1", false, TaskStatus::InProgress).unwrap_err().code(),
            "invalid_input"
        );
        assert!(check_create(&Actor::Human, "p1", false, TaskStatus::InProgress).is_ok());
        for status in [TaskStatus::InReview, TaskStatus::Done] {
            assert!(check_create(&Actor::Human, "p1", false, status).is_err());
        }
        assert_eq!(
            check_create(&Actor::Human, "p1", true, TaskStatus::Todo).unwrap_err().code(),
            "invalid_state"
        );
        let reader = agent(Some("s1"), AgentAccess::ReadOnly, ProjectScope::All);
        assert_eq!(check_create(&reader, "p1", false, TaskStatus::Todo).unwrap_err().code(), "forbidden");
        assert!(check_create(&Actor::System, "p1", false, TaskStatus::Todo).is_err());
    }

    #[test]
    fn only_the_human_edits_a_task() {
        let mine = held_by("s1", TaskStatus::InProgress);
        assert!(check_edit(&Actor::Human, &mine).is_ok());
        assert!(check_edit(&standard_agent("s1"), &mine).is_err());
    }

    #[test]
    fn only_the_human_decides_a_review() {
        let in_review = held_by("s1", TaskStatus::InReview);
        assert!(check_review_decision(&Actor::Human, &in_review).is_ok());
        assert!(check_review_decision(&standard_agent("s1"), &in_review).is_err());
        assert!(check_review_decision(&Actor::System, &in_review).is_err());
        assert!(check_review_decision(&Actor::Human, &held_by("s1", TaskStatus::InProgress)).is_err());
        assert_eq!(ReviewDecision::Approve.resulting_status(), TaskStatus::Done);
        assert_eq!(ReviewDecision::RequestChanges.resulting_status(), TaskStatus::InProgress);
    }

    #[test]
    fn only_the_human_marks_files_looked_at_and_changes_need_a_reason() {
        let facts = TaskFacts {
            project_id: "p".into(),
            status: TaskStatus::InReview,
            assignee: None,
            is_blocked: false,
            unmet_dependencies: 0,
        };
        assert!(check_mark_viewed(&Actor::Human, &facts).is_ok());
        assert!(check_mark_viewed(&standard_agent("s1"), &facts).is_err());
        assert!(check_change_request(true, 0).is_ok());
        assert!(check_change_request(false, 2).is_ok());
        assert!(check_change_request(false, 0).is_err());
    }
}
