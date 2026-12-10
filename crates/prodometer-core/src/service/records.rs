//! What the services accept and return. These mirror `apps/desktop/src/domain/types.ts`
//! and `services/client.ts`; that file will later be generated from these.
//!
//! Patches use `Option<T>` for "leave unchanged" and `Option<Option<T>>` where a value
//! can also be cleared.

use crate::domain::progress::{Progress, ProgressMethod};
use crate::domain::project::ProjectStatus;
use crate::domain::task::{Priority, TaskStatus};
use crate::domain::ActorKind;

pub type Id = String;
/// Unix epoch milliseconds, UTC.
pub type Timestamp = i64;

// ---- Workspaces -----------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Workspace {
    pub id: Id,
    pub name: String,
    pub created_at: Timestamp,
    pub archived_at: Option<Timestamp>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkspaceList {
    pub workspaces: Vec<Workspace>,
    pub active_id: Id,
}

// ---- Projects -------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Project {
    pub id: Id,
    pub key: String,
    pub name: String,
    pub description: String,
    pub business_purpose: String,
    pub status: ProjectStatus,
    pub priority: Priority,
    pub start_date: Option<String>,
    pub target_date: Option<String>,
    pub progress_method: ProgressMethod,
    pub manual_progress_pct: Option<u8>,
    pub version: i64,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Repository {
    pub id: Id,
    pub project_id: Id,
    pub name: String,
    pub role: String,
    pub local_path: Option<String>,
    pub remote_url: Option<String>,
    pub default_branch: Option<String>,
    pub created_at: Timestamp,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Milestone {
    pub id: Id,
    pub project_id: Id,
    pub title: String,
    pub description: String,
    pub target_date: Option<String>,
    pub weight: u32,
    pub completed_at: Option<Timestamp>,
    pub created_at: Timestamp,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectSummary {
    pub project: Project,
    pub progress: Progress,
    pub open_tasks: u32,
    pub in_review: u32,
    pub blocked: u32,
    /// Open tasks whose due date is before today (UTC).
    pub overdue: u32,
    /// Sessions working, blocked or awaiting review. Stale sessions are not counted.
    pub active_agents: u32,
    pub repository_count: u32,
    pub next_milestone: Option<Milestone>,
    pub last_activity_at: Option<Timestamp>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectDetail {
    pub summary: ProjectSummary,
    pub repositories: Vec<Repository>,
    pub milestones: Vec<Milestone>,
}

#[derive(Debug, Clone, Default)]
pub struct ProjectInput {
    pub name: String,
    pub key: String,
    pub description: Option<String>,
    pub business_purpose: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub start_date: Option<String>,
    pub target_date: Option<String>,
    pub progress_method: Option<String>,
    pub manual_progress_pct: Option<i64>,
}

#[derive(Debug, Clone, Default)]
pub struct ProjectPatch {
    pub name: Option<String>,
    pub key: Option<String>,
    pub description: Option<String>,
    pub business_purpose: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub start_date: Option<Option<String>>,
    pub target_date: Option<Option<String>>,
    pub progress_method: Option<String>,
    pub manual_progress_pct: Option<Option<i64>>,
}

#[derive(Debug, Clone, Default)]
pub struct RepositoryInput {
    pub name: String,
    pub role: Option<String>,
    pub local_path: Option<String>,
    pub remote_url: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct MilestoneInput {
    pub title: String,
    pub description: Option<String>,
    pub target_date: Option<String>,
    pub weight: Option<i64>,
}

#[derive(Debug, Clone, Default)]
pub struct MilestonePatch {
    pub title: Option<String>,
    pub description: Option<String>,
    pub target_date: Option<Option<String>>,
    pub weight: Option<i64>,
}

// ---- Tasks ----------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TaskAssignee {
    Human,
    /// `agent_name` is what the agent said about itself. Display only.
    Agent {
        session_id: Id,
        agent_name: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewState {
    Pending,
    Approved,
    ChangesRequested,
}

impl ReviewState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Approved => "approved",
            Self::ChangesRequested => "changes_requested",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        [Self::Pending, Self::Approved, Self::ChangesRequested].into_iter().find(|s| s.as_str() == text)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Task {
    pub id: Id,
    pub project_id: Id,
    /// `KEY-12`.
    pub display_id: String,
    pub number: i64,
    pub repository_id: Option<Id>,
    pub milestone_id: Option<Id>,
    pub title: String,
    pub description: String,
    pub acceptance_criteria: String,
    pub status: TaskStatus,
    pub priority: Priority,
    pub due_date: Option<String>,
    pub rank: String,
    pub assignee: Option<TaskAssignee>,
    pub is_blocked: bool,
    pub blocked_reason: Option<String>,
    pub review_state: Option<ReviewState>,
    pub review_summary: Option<String>,
    pub review_note: Option<String>,
    pub completed_at: Option<Timestamp>,
    pub created_by: ActorKind,
    pub version: i64,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChecklistItem {
    pub id: Id,
    pub task_id: Id,
    pub text: String,
    pub is_done: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CommentKind {
    Comment,
    Progress,
    Blocker,
    Review,
}

impl CommentKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Comment => "comment",
            Self::Progress => "progress",
            Self::Blocker => "blocker",
            Self::Review => "review",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        [Self::Comment, Self::Progress, Self::Blocker, Self::Review].into_iter().find(|k| k.as_str() == text)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TaskComment {
    pub id: Id,
    pub task_id: Id,
    pub kind: CommentKind,
    pub author_kind: ActorKind,
    pub author_label: String,
    pub body: String,
    pub created_at: Timestamp,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkKind {
    Commit,
    PullRequest,
}

impl LinkKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Commit => "commit",
            Self::PullRequest => "pull_request",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TaskLink {
    pub id: Id,
    pub task_id: Id,
    pub kind: LinkKind,
    pub commit_sha: Option<String>,
    pub url: Option<String>,
    pub title: String,
    pub added_by: ActorKind,
    pub created_at: Timestamp,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DependencyRef {
    pub id: Id,
    pub display_id: String,
    pub title: String,
    pub status: TaskStatus,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TaskDetail {
    pub task: Task,
    pub checklist: Vec<ChecklistItem>,
    pub comments: Vec<TaskComment>,
    pub links: Vec<TaskLink>,
    pub depends_on: Vec<DependencyRef>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AssigneeFilter {
    Human,
    Unassigned,
    Session(Id),
}

#[derive(Debug, Clone, Default)]
pub struct TaskFilter {
    pub project_id: Option<Id>,
    pub status: Option<TaskStatus>,
    pub priority: Option<Priority>,
    pub repository_id: Option<Id>,
    pub assignee: Option<AssigneeFilter>,
    pub blocked_only: bool,
    pub include_archived_projects: bool,
}

#[derive(Debug, Clone, Default)]
pub struct TaskInput {
    pub project_id: Id,
    pub title: String,
    pub description: Option<String>,
    pub acceptance_criteria: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub due_date: Option<String>,
    pub repository_id: Option<Id>,
    pub milestone_id: Option<Id>,
}

#[derive(Debug, Clone, Default)]
pub struct TaskPatch {
    pub title: Option<String>,
    pub description: Option<String>,
    pub acceptance_criteria: Option<String>,
    pub priority: Option<String>,
    pub due_date: Option<Option<String>>,
    pub repository_id: Option<Option<Id>>,
    pub milestone_id: Option<Option<Id>>,
}

/// Where a task lands in a column: directly below `above_task_id` and directly above
/// `below_task_id`. Either may be absent; with neither, the task goes to the end.
#[derive(Debug, Clone)]
pub struct TaskPlacement {
    pub status: TaskStatus,
    pub above_task_id: Option<Id>,
    pub below_task_id: Option<Id>,
}

// ---- Activity -------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActivityEvent {
    pub id: Id,
    pub occurred_at: Timestamp,
    pub event_type: String,
    pub source: ActorKind,
    pub actor_label: String,
    pub project_id: Option<Id>,
    pub entity_kind: Option<String>,
    pub entity_id: Option<Id>,
    pub description: String,
}

#[derive(Debug, Clone, Default)]
pub struct ActivityFilter {
    pub project_id: Option<Id>,
    pub source: Option<ActorKind>,
    pub event_type_prefix: Option<String>,
    /// Inclusive bounds as unix milliseconds. The adapter converts the user's calendar
    /// dates using their time zone.
    pub from: Option<Timestamp>,
    pub to: Option<Timestamp>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Page<T> {
    pub items: Vec<T>,
    /// Pass back to fetch the next page; `None` when there is no more.
    pub next_cursor: Option<String>,
}
