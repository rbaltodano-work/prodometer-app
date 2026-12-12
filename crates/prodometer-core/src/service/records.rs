//! What the services accept and return. These mirror `apps/desktop/src/domain/types.ts`
//! and `services/client.ts`; that file will later be generated from these.
//!
//! Patches use `Option<T>` for "leave unchanged" and `Option<Option<T>>` where a value
//! can also be cleared.

use crate::domain::agent::SessionState;
use crate::domain::attention::AttentionReason;
use crate::domain::communication::{Channel, CommunicationStatus};
use crate::domain::context::{ContextCategory, ProposalStatus};
use crate::domain::progress::{Progress, ProgressMethod};
use crate::domain::project::{ProjectColor, ProjectStatus};
use crate::domain::task::{Priority, TaskStatus};
use crate::domain::value::{Cadence, Certainty, ValueCategory, ValueSummary};
use crate::domain::{ActorKind, AgentAccess};
use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// A field that is present in a patch: `null` clears it, a value sets it. Absent fields
/// stay `None` (unchanged) through `#[serde(default)]`.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

pub type Id = String;
/// Unix epoch milliseconds, UTC.
pub type Timestamp = i64;

// ---- Workspaces -----------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: Id,
    pub name: String,
    /// One of `domain::workspace::WORKSPACE_ICONS`: the one chosen, or else the one that
    /// suits the name.
    pub icon: String,
    /// The colour the icon is drawn in, if one has been chosen.
    pub color: Option<ProjectColor>,
    pub created_at: Timestamp,
    pub archived_at: Option<Timestamp>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceList {
    pub workspaces: Vec<Workspace>,
    pub active_id: Id,
}

// ---- Projects -------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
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
    pub color: ProjectColor,
    pub version: i64,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDetail {
    #[serde(flatten)]
    pub summary: ProjectSummary,
    pub repositories: Vec<Repository>,
    pub milestones: Vec<Milestone>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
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
    pub color: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct ProjectPatch {
    pub name: Option<String>,
    pub key: Option<String>,
    pub description: Option<String>,
    pub business_purpose: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    #[serde(deserialize_with = "present")]
    pub start_date: Option<Option<String>>,
    #[serde(deserialize_with = "present")]
    pub target_date: Option<Option<String>>,
    pub progress_method: Option<String>,
    #[serde(deserialize_with = "present")]
    pub manual_progress_pct: Option<Option<i64>>,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct RepositoryInput {
    pub name: String,
    pub role: Option<String>,
    pub local_path: Option<String>,
    pub remote_url: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct MilestoneInput {
    pub title: String,
    pub description: Option<String>,
    pub target_date: Option<String>,
    pub weight: Option<i64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct MilestonePatch {
    pub title: Option<String>,
    pub description: Option<String>,
    #[serde(deserialize_with = "present")]
    pub target_date: Option<Option<String>>,
    pub weight: Option<i64>,
}

// ---- Tasks ----------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum TaskAssignee {
    Human,
    /// `agent_name` is what the agent said about itself. Display only.
    Agent {
        session_id: Id,
        agent_name: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistItem {
    pub id: Id,
    pub task_id: Id,
    pub text: String,
    pub is_done: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskComment {
    pub id: Id,
    pub task_id: Id,
    pub kind: CommentKind,
    pub author_kind: ActorKind,
    pub author_label: String,
    pub body: String,
    pub created_at: Timestamp,
    /// The lines the comment is about, when it was left on the task's changes.
    pub anchor: Option<CommentAnchor>,
}

/// Which line numbers an anchor counts: before the commit (`old`) or after it (`new`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LineSide {
    Old,
    New,
}

impl LineSide {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Old => "old",
            Self::New => "new",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "old" => Some(Self::Old),
            "new" => Some(Self::New),
            _ => None,
        }
    }
}

/// Lines of one file in one commit of a task.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentAnchor {
    #[serde(default)]
    pub repository_id: Option<Id>,
    pub commit_sha: String,
    pub path: String,
    pub side: LineSide,
    pub line_start: u32,
    pub line_end: u32,
}

/// A file the agent asked the reviewer to look at closely, and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFocus {
    pub path: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyRef {
    pub id: Id,
    pub display_id: String,
    pub title: String,
    pub status: TaskStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskDetail {
    #[serde(flatten)]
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
    /// Only tasks a session could claim now.
    pub available_only: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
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

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct TaskPatch {
    pub title: Option<String>,
    pub description: Option<String>,
    pub acceptance_criteria: Option<String>,
    pub priority: Option<String>,
    #[serde(deserialize_with = "present")]
    pub due_date: Option<Option<String>>,
    #[serde(deserialize_with = "present")]
    pub repository_id: Option<Option<Id>>,
    #[serde(deserialize_with = "present")]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page<T> {
    pub items: Vec<T>,
    /// Pass back to fetch the next page; `None` when there is no more.
    pub next_cursor: Option<String>,
}

// ---- Communications -------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Communication {
    pub id: Id,
    pub project_id: Option<Id>,
    pub channel: Channel,
    /// Who it was with, as the person wrote it.
    pub counterpart: String,
    pub subject: String,
    pub body: String,
    pub occurred_at: Timestamp,
    pub is_request: bool,
    pub status: CommunicationStatus,
    /// Tasks made from it.
    pub task_ids: Vec<Id>,
    pub created_at: Timestamp,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct CommunicationInput {
    pub project_id: Option<Id>,
    pub channel: String,
    pub counterpart: Option<String>,
    pub subject: String,
    pub body: Option<String>,
    /// When it happened; now when absent.
    pub occurred_at: Option<Timestamp>,
    pub is_request: bool,
}

// ---- Business value -------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ValueEntry {
    pub id: Id,
    pub project_id: Id,
    pub category: ValueCategory,
    pub certainty: Certainty,
    pub label: String,
    /// Minor units (cents). `None` for hours and qualitative entries.
    pub amount_minor: Option<i64>,
    pub currency: String,
    pub hours_hundredths: Option<i64>,
    pub cadence: Cadence,
    pub escalation_bps: i32,
    pub period_start: Option<String>,
    pub period_end: Option<String>,
    pub assumptions: String,
    pub source: String,
    pub evidence: String,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct ValueEntryInput {
    pub project_id: Id,
    pub category: String,
    pub certainty: String,
    pub label: String,
    pub amount_minor: Option<i64>,
    /// `USD` when absent.
    pub currency: Option<String>,
    pub hours_hundredths: Option<i64>,
    pub cadence: Option<String>,
    pub escalation_bps: Option<i64>,
    pub period_start: Option<String>,
    pub period_end: Option<String>,
    pub assumptions: Option<String>,
    pub source: Option<String>,
    pub evidence: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct ValueEntryPatch {
    pub category: Option<String>,
    pub certainty: Option<String>,
    pub label: Option<String>,
    #[serde(deserialize_with = "present")]
    pub amount_minor: Option<Option<i64>>,
    pub currency: Option<String>,
    #[serde(deserialize_with = "present")]
    pub hours_hundredths: Option<Option<i64>>,
    pub cadence: Option<String>,
    pub escalation_bps: Option<i64>,
    #[serde(deserialize_with = "present")]
    pub period_start: Option<Option<String>>,
    #[serde(deserialize_with = "present")]
    pub period_end: Option<Option<String>>,
    pub assumptions: Option<String>,
    pub source: Option<String>,
    pub evidence: Option<String>,
}

/// Totals over a period, both ends inclusive, with how many entries went into them.
/// Serialized as the interface's `ValueSummary`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValueReport {
    pub start: String,
    pub end: String,
    pub summary: ValueSummary,
    pub entry_count: usize,
}

// ---- Agents ---------------------------------------------------------------

/// What an agent has told Prodometer about itself. Everything but `state` is
/// self-reported; `state` is derived from the report and how long ago it came.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSession {
    pub id: Id,
    pub project_id: Id,
    pub agent_name: String,
    pub client_name: String,
    pub repository_id: Option<Id>,
    pub working_directory: Option<String>,
    pub branch: Option<String>,
    pub task_id: Option<Id>,
    pub task_display_id: Option<String>,
    pub intended_scope: String,
    pub state: SessionState,
    pub status_note: String,
    /// Declared paths, normalized, forward slashes. `.` is the whole repository.
    pub scopes: Vec<String>,
    pub started_at: Timestamp,
    pub last_seen_at: Timestamp,
    pub ended_at: Option<Timestamp>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct SessionRegistration {
    pub project_id: Id,
    pub agent_name: String,
    pub client_name: Option<String>,
    pub repository_id: Option<Id>,
    pub working_directory: Option<String>,
    pub branch: Option<String>,
    pub intended_scope: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct SessionReport {
    /// `idle`, `working`, `blocked`, `awaiting_review` or `completed`.
    pub status: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct WorkScopeInput {
    pub repository_id: Option<Id>,
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentCredential {
    pub id: Id,
    pub label: String,
    pub token_hint: String,
    pub access: AgentAccess,
    /// `None` means every project in the workspace.
    pub project_ids: Option<Vec<Id>>,
    pub created_at: Timestamp,
    pub last_used_at: Option<Timestamp>,
    pub revoked_at: Option<Timestamp>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct CredentialInput {
    pub label: String,
    /// `read_only` or `standard`.
    pub access: String,
    pub project_ids: Option<Vec<Id>>,
}

/// A new credential and its token. The token is returned here once and never stored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssuedCredential {
    pub credential: AgentCredential,
    pub token: String,
}

// ---- Context --------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextRecord {
    pub id: Id,
    pub project_id: Id,
    pub category: ContextCategory,
    pub kind: String,
    pub title: String,
    pub body: String,
    pub content_hash: String,
    pub created_by: ActorKind,
    pub version: i64,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct ContextRecordInput {
    pub project_id: Id,
    pub category: String,
    pub kind: Option<String>,
    pub title: String,
    pub body: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct ContextRecordPatch {
    pub title: Option<String>,
    pub body: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum ProposalTarget {
    Record { record_id: Id, title: String },
    NewRecord { title: String },
    Document { document_id: Id, path: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextProposal {
    pub id: Id,
    pub project_id: Id,
    pub target: ProposalTarget,
    pub proposed_content: String,
    /// What the target contained when the proposal was made.
    pub base_content: String,
    /// What the target contains now. Differs from `base_content` when there is a conflict.
    pub current_content: String,
    pub has_conflict: bool,
    pub rationale: String,
    pub status: ProposalStatus,
    /// What the agent called itself. Display only.
    pub proposed_by: String,
    pub decision_note: Option<String>,
    pub created_at: Timestamp,
    pub decided_at: Option<Timestamp>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProposalTargetInput {
    /// `base_hash` is the `content_hash` the agent read.
    Record {
        record_id: Id,
        base_hash: String,
    },
    NewRecord {
        title: String,
        kind: Option<String>,
    },
    /// A repository document; `base_hash` is the hash `get_context_document` returned.
    Document {
        document_id: Id,
        base_hash: String,
    },
}

#[derive(Debug, Clone)]
pub struct ProposalInput {
    pub project_id: Id,
    pub target: ProposalTargetInput,
    pub proposed_content: String,
    pub rationale: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProposalDecision {
    Approve,
    Reject,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct DecisionOptions {
    /// The text to apply instead of the proposed one. Required when the target changed.
    pub edited_content: Option<String>,
    pub note: Option<String>,
}

// ---- Inbox ----------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    pub id: Id,
    pub kind: String,
    /// `info`, `attention` or `urgent`.
    pub severity: String,
    pub title: String,
    pub body: String,
    pub project_id: Option<Id>,
    pub entity_kind: Option<String>,
    pub entity_id: Option<Id>,
    pub is_read: bool,
    /// `open`, `resolved` or `dismissed`.
    pub state: String,
    pub created_at: Timestamp,
}

// ---- Overview -------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PriorityItem {
    pub task: Task,
    pub project_name: String,
    pub score: u32,
    /// Heaviest first.
    pub reasons: Vec<AttentionReason>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverviewAgent {
    #[serde(flatten)]
    pub session: AgentSession,
    pub project_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub projects: Vec<ProjectSummary>,
    pub priorities: Vec<PriorityItem>,
    pub notifications: Vec<Notification>,
    pub open_notification_count: usize,
    pub agents: Vec<OverviewAgent>,
    pub recent_activity: Vec<ActivityEvent>,
    pub value: ValueReport,
}

// ---- Search ---------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SearchKind {
    Project,
    Task,
    Communication,
    Context,
}

impl SearchKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Project => "project",
            Self::Task => "task",
            Self::Communication => "communication",
            Self::Context => "context",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub kind: SearchKind,
    pub id: Id,
    /// `None` for a communication not filed under a project.
    pub project_id: Option<Id>,
    pub project_name: Option<String>,
    /// A task's `KEY-12` or a project's key; otherwise `None`.
    pub display_id: Option<String>,
    pub title: String,
    /// Where the words were found when that was not the title, else the start of the text.
    pub excerpt: String,
}

// ---- Progress reports -----------------------------------------------------

/// What to report on. The adapter converts the chosen dates into `from` and `to` using
/// the person's time zone; both ends are included.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct ReportRequest {
    pub start: String,
    pub end: String,
    pub from: Timestamp,
    pub to: Timestamp,
    /// One project, or every project with something to report when `None`.
    pub project_id: Option<Id>,
}

/// What the person did between two dates. Only their own actions are counted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressReport {
    pub start: String,
    pub end: String,
    pub from: Timestamp,
    /// The end of the span counted: the end of the last day, or now when that is sooner.
    pub to: Timestamp,
    pub generated_at: Timestamp,
    pub projects: Vec<ReportProject>,
    pub tasks_completed: u32,
    pub milestones_completed: u32,
    /// Repositories with at least one task completed in the period.
    pub repositories_with_work: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportProject {
    pub id: Id,
    pub key: String,
    pub name: String,
    pub status: ProjectStatus,
    /// Progress as it stands now, with how it was produced. Not a figure for the period.
    pub progress: Progress,
    pub milestones: Vec<ReportMilestone>,
    /// Every repository of the project, then tasks tied to none when there are any.
    pub repositories: Vec<ReportRepository>,
    /// Counts of other work, in `OtherWork::ALL` order, only those above zero.
    pub other_work: Vec<ReportCount>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportMilestone {
    pub id: Id,
    pub title: String,
    pub completed_at: Timestamp,
    /// Reopened since, so it is not complete now.
    pub reopened: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportRepository {
    /// `None` for the tasks tied to no repository.
    pub id: Option<Id>,
    pub name: Option<String>,
    pub remote_url: Option<String>,
    pub tasks: Vec<ReportTask>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportTask {
    pub id: Id,
    pub display_id: String,
    pub title: String,
    pub priority: Priority,
    /// The last time the person completed it within the period.
    pub completed_at: Timestamp,
    /// Moved out of Done since, so it is not done now.
    pub reopened: bool,
    pub links: Vec<TaskLink>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportCount {
    pub kind: crate::domain::report::OtherWork,
    pub count: u32,
}

impl Serialize for ValueReport {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;

        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Currency<'a> {
            savings: &'a crate::domain::value::ByCertainty,
            cost_avoidance: &'a crate::domain::value::ByCertainty,
            revenue: &'a crate::domain::value::ByCertainty,
            costs: &'a crate::domain::value::ByCertainty,
            vendor_reference: i64,
            projected_benefit: i64,
            verified_benefit: i64,
        }
        struct ByCurrency<'a>(&'a ValueSummary);
        impl Serialize for ByCurrency<'_> {
            fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                let mut map = serializer.serialize_map(Some(self.0.by_currency.len()))?;
                for (code, c) in &self.0.by_currency {
                    map.serialize_entry(
                        code,
                        &Currency {
                            savings: &c.savings,
                            cost_avoidance: &c.cost_avoidance,
                            revenue: &c.revenue,
                            costs: &c.costs,
                            vendor_reference: c.vendor_reference,
                            projected_benefit: c.projected_benefit(),
                            verified_benefit: c.verified_benefit(),
                        },
                    )?;
                }
                map.end()
            }
        }
        #[derive(Serialize)]
        struct Horizon<'a> {
            start: &'a str,
            end: &'a str,
        }
        let mut map = serializer.serialize_map(Some(5))?;
        map.serialize_entry("horizon", &Horizon { start: &self.start, end: &self.end })?;
        map.serialize_entry("byCurrency", &ByCurrency(&self.summary))?;
        map.serialize_entry("hoursSavedHundredths", &self.summary.hours_saved)?;
        map.serialize_entry("operationalImprovements", &self.summary.operational_improvements)?;
        map.serialize_entry("entryCount", &self.entry_count)?;
        map.end()
    }
}
