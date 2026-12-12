// Shapes that cross the boundary between the interface and the backend.
//
// These are written by hand for now and mirror the database schema in
// crates/prodometer-core/migrations. Once the Rust services exist they will be generated
// from the Rust types, and this file will be replaced by the generated one.

export type Id = string;
/** Unix epoch milliseconds, UTC. */
export type Timestamp = number;
/** Calendar date, `YYYY-MM-DD`. */
export type IsoDate = string;

export type ActorKind = 'human' | 'agent' | 'integration' | 'system';

// ---- Workspaces -----------------------------------------------------------

/** The icons a workspace can have, in the picker's order. Keep it in step with `WORKSPACE_ICONS` in prodometer-core (and the registry's CHECK). */
export const WORKSPACE_ICON_NAMES = [
  'briefcase', 'building', 'home', 'user', 'users', 'laptop', 'code', 'wrench', 'rocket', 'flask',
  'book', 'school', 'palette', 'camera', 'heart', 'star', 'leaf', 'globe', 'cart', 'plane',
] as const;
export type WorkspaceIconName = (typeof WORKSPACE_ICON_NAMES)[number];
export const DEFAULT_WORKSPACE_ICON: WorkspaceIconName = 'briefcase';

export interface Workspace {
  id: Id;
  name: string;
  icon: WorkspaceIconName;
  /** The colour the icon is drawn in (a folder colour); null draws it in the text colour. */
  color: ProjectColor | null;
  createdAt: Timestamp;
  archivedAt: Timestamp | null;
}

// ---- Projects -------------------------------------------------------------

/** Stages in listing order. The Projects page sorts by this and the status drop-down shows it; keep it in step with `ProjectStatus::ALL` in prodometer-core. */
export const PROJECT_STATUSES = ['active', 'on_hold', 'maintenance', 'planning', 'archived', 'completed'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const PROGRESS_METHODS = ['manual', 'milestones', 'tasks'] as const;
export type ProgressMethod = (typeof PROGRESS_METHODS)[number];

/**
 * A project's folder colour, by name, in the order the picker shows them. Each name is drawn
 * with its own token, `--project-color-<name>` (styles/tokens.css). Mirrors `ProjectColor` in
 * prodometer-core.
 */
export const PROJECT_COLORS = ['blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple', 'grey'] as const;
export type ProjectColor = (typeof PROJECT_COLORS)[number];

export interface Project {
  id: Id;
  /** Prefix of task identifiers, e.g. `ATLAS`. */
  key: string;
  name: string;
  description: string;
  businessPurpose: string;
  status: ProjectStatus;
  priority: Priority;
  startDate: IsoDate | null;
  targetDate: IsoDate | null;
  progressMethod: ProgressMethod;
  manualProgressPct: number | null;
  /** The colour of the project's folder icon. */
  color: ProjectColor;
  version: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Repository {
  id: Id;
  projectId: Id;
  name: string;
  role: string;
  localPath: string | null;
  remoteUrl: string | null;
  defaultBranch: string | null;
  createdAt: Timestamp;
}

/**
 * What Git says about a linked repository's folder, read when asked and never stored.
 * `state` says whether it could be read:
 *   ok              read; the fields below are filled in
 *   no_folder       the link has a remote address but no folder on this computer
 *   missing         no folder at the linked path
 *   not_repository  a folder, but not inside a Git repository
 *   unsafe          Git refused it as owned by another user (safe.directory)
 *   git_missing     no `git` program on this computer
 *   unavailable     this backend cannot read Git (a static build of the browser preview)
 *   error           Git failed for another reason; `message` says what it said
 */
export type RepositoryState = 'ok' | 'no_folder' | 'missing' | 'not_repository' | 'unsafe' | 'git_missing' | 'unavailable' | 'error';

export interface RepositoryCommit {
  hash: string;
  shortHash: string;
  /** Parent hashes, first parent first; two or more for a merge. Drawn as the history graph. */
  parents: string[];
  subject: string;
  /** The message after the subject line; empty when there is none. */
  body: string;
  author: string;
  committedAt: Timestamp;
  /** Against the first parent, so a merge counts what it brought in. Binary files add no lines. */
  filesChanged: number;
  insertions: number;
  deletions: number;
}

export interface RepositoryStatus {
  repositoryId: Id;
  state: RepositoryState;
  /** Why it could not be read, in words fit to show; null when `state` is ok. */
  message: string | null;
  checkedAt: Timestamp;
  /** The repository's top folder, which may be above the linked one. */
  root: string | null;
  /** The checked-out branch; null when the head is detached or nothing was read. */
  branch: string | null;
  headHash: string | null;
  upstream: { name: string; ahead: number; behind: number } | null;
  /** Files with uncommitted changes, by kind. A file can be both staged and unstaged. */
  changes: { staged: number; unstaged: number; untracked: number; conflicted: number } | null;
  /** Newest first. */
  recentCommits: RepositoryCommit[];
  /** The `origin` remote as Git has it, with any user name or password removed. */
  remoteUrl: string | null;
  /** The branch `origin/HEAD` points to, when Git knows it. */
  defaultBranch: string | null;
}

export interface RepositoryDiffLine {
  kind: 'context' | 'added' | 'removed';
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface RepositoryDiffFile {
  path: string;
  /** The earlier path when the file was renamed; otherwise null. */
  oldPath: string | null;
  change: 'added' | 'removed' | 'modified' | 'renamed';
  /** A binary file is named, never shown. */
  binary: boolean;
  insertions: number;
  deletions: number;
  hunks: { header: string; lines: RepositoryDiffLine[] }[];
  /** Some lines were left out to keep the page quick; the counts above are still complete. */
  truncated: boolean;
}

export type RepositoryDiffState =
  | 'ok'
  | 'no_upstream'
  | 'no_base'
  | 'no_commits'
  | 'no_commit'
  | 'too_large'
  | 'git_missing'
  | 'no_folder'
  | 'unavailable'
  | 'error';

/**
 * What a diff compares:
 *   upstream     the branch and its staged changes against the upstream as Git last fetched it
 *   uncommitted  everything not committed yet (working tree and new files) against the last commit
 *   branch       the branch's own commits, against where it left the default branch
 *   commit       one commit against its first parent
 */
export const DIFF_SOURCES = ['upstream', 'uncommitted', 'branch', 'commit'] as const;
export type DiffSource = (typeof DIFF_SOURCES)[number];

export interface DiffRequest {
  source: DiffSource;
  /** The commit, for `source: 'commit'`: a full or abbreviated hash. */
  commit?: string;
  /** Leave out changes that only add, remove or change spaces and tabs. */
  ignoreWhitespace?: boolean;
}

/**
 * A linked repository compared as `source` says. Read-only, never stored, and never fetched:
 * for the upstream, `fetchedAt` says how old Git's copy of it is.
 */
export interface RepositoryDiff {
  repositoryId: Id;
  source: DiffSource;
  state: RepositoryDiffState;
  message: string | null;
  checkedAt: Timestamp;
  /** What is compared with: the upstream branch (origin/main), HEAD, the default branch, or the parent commit. */
  base: string | null;
  baseHash: string | null;
  /** When Git last fetched; null when it never has since cloning. */
  fetchedAt: Timestamp | null;
  files: RepositoryDiffFile[];
  /** Files beyond the limit, counted but not listed. */
  omittedFiles: number;
  /** Changed files not staged, and new files Git does not track: left out of the upstream comparison. */
  unstaged: number;
  untracked: number;
  /** The commit shown, for `source: 'commit'`. */
  commit: RepositoryCommit | null;
}

export interface Milestone {
  id: Id;
  projectId: Id;
  title: string;
  description: string;
  targetDate: IsoDate | null;
  weight: number;
  completedAt: Timestamp | null;
  createdAt: Timestamp;
}

/** A progress figure always travels with how it was produced. */
export interface Progress {
  percent: number | null;
  method: ProgressMethod;
  basis: string;
}

export interface ProjectSummary {
  project: Project;
  progress: Progress;
  openTasks: number;
  inReview: number;
  blocked: number;
  /** Open tasks whose due date is before today. */
  overdue: number;
  /** Sessions currently working, blocked or awaiting review. Stale sessions are not counted. */
  activeAgents: number;
  repositoryCount: number;
  nextMilestone: Milestone | null;
  lastActivityAt: Timestamp | null;
}

export interface ProjectDetail extends ProjectSummary {
  repositories: Repository[];
  milestones: Milestone[];
}

// ---- Tasks ----------------------------------------------------------------

export const TASK_STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export type Assignee = { kind: 'human' } | { kind: 'agent'; sessionId: Id; agentName: string };

export type ReviewState = 'pending' | 'approved' | 'changes_requested';

export interface Task {
  id: Id;
  projectId: Id;
  /** `KEY-12`. */
  displayId: string;
  number: number;
  repositoryId: Id | null;
  milestoneId: Id | null;
  title: string;
  description: string;
  acceptanceCriteria: string;
  status: TaskStatus;
  priority: Priority;
  dueDate: IsoDate | null;
  rank: string;
  assignee: Assignee | null;
  isBlocked: boolean;
  blockedReason: string | null;
  reviewState: ReviewState | null;
  reviewSummary: string | null;
  reviewNote: string | null;
  completedAt: Timestamp | null;
  createdBy: ActorKind;
  version: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ChecklistItem {
  id: Id;
  taskId: Id;
  text: string;
  isDone: boolean;
}

export type CommentKind = 'comment' | 'progress' | 'blocker' | 'review';

export interface TaskComment {
  id: Id;
  taskId: Id;
  kind: CommentKind;
  authorKind: ActorKind;
  authorLabel: string;
  body: string;
  createdAt: Timestamp;
  /** The lines the comment is about, when it was left on the task's changes. */
  anchor: CommentAnchor | null;
}

/** Lines of one file in one of a task's commits. `old` counts lines before the commit, `new` after it. */
export interface CommentAnchor {
  repositoryId: Id | null;
  commitSha: string;
  path: string;
  side: 'old' | 'new';
  lineStart: number;
  lineEnd: number;
}

/** A file or folder the agent asked the reviewer to look at closely, and why. */
export interface ReviewFocus {
  path: string;
  note: string;
}

/** One changed file in one of a task's commits, with what the review knows about it. */
export interface ReviewFile extends RepositoryDiffFile {
  /** The person marked this file, in this commit, as looked at. */
  viewed: boolean;
  /** Why the agent asked for this file to be looked at closely, when it did. */
  focusNote: string | null;
  /** The agent declared a scope and this file is not in it. */
  outsideScope: boolean;
}

export type CommitChangesState = 'ok' | 'not_found' | 'no_folder' | 'no_commit' | 'too_large' | 'git_missing' | 'unavailable' | 'error';

/** One commit linked to a task, compared with its parent. */
export interface CommitChanges {
  /** The hash as it was linked (it may be abbreviated). */
  sha: string;
  repositoryId: Id | null;
  repositoryName: string | null;
  state: CommitChangesState;
  message: string | null;
  commit: RepositoryCommit | null;
  files: ReviewFile[];
  omittedFiles: number;
}

/** What a task changed: the diff of each linked commit, read now from the linked repositories. */
export interface TaskChanges {
  taskId: Id;
  checkedAt: Timestamp;
  /** In the order they were linked. */
  commits: CommitChanges[];
  /** What the agent asked the reviewer to look at closely when it submitted the task. */
  focus: ReviewFocus[];
  /** Paths the task's agent sessions declared they would change; empty when none did. */
  declaredScope: string[];
  /** Changed files no declared scope contains. Empty when no scope was declared. */
  outsideScope: string[];
}

/** A pull request's state, review and checks, read now with the GitHub CLI. Never stored. */
export interface PullRequestStatus {
  url: string;
  state: 'ok' | 'off' | 'not_github' | 'gh_missing' | 'signed_out' | 'unavailable' | 'error';
  message: string | null;
  checkedAt: Timestamp;
  number: number | null;
  title: string | null;
  prState: 'open' | 'closed' | 'merged' | null;
  isDraft: boolean;
  reviewDecision: 'approved' | 'changes_requested' | 'review_required' | null;
  checks: { passed: number; failed: number; pending: number; skipped: number };
  /** Names of the checks that failed, at most ten. */
  failingChecks: string[];
}

export interface GithubSettings {
  /** Pull requests linked to tasks may be read with the GitHub CLI. Off until the person turns it on. */
  enabled: boolean;
  /** The installed GitHub CLI's version, or null when there is none. */
  cliVersion: string | null;
}

export interface TaskLink {
  id: Id;
  taskId: Id;
  kind: 'commit' | 'pull_request';
  commitSha: string | null;
  url: string | null;
  title: string;
  addedBy: ActorKind;
  createdAt: Timestamp;
}

export interface TaskDetail extends Task {
  checklist: ChecklistItem[];
  comments: TaskComment[];
  links: TaskLink[];
  /** Tasks this one depends on. */
  dependsOn: Array<Pick<Task, 'id' | 'displayId' | 'title' | 'status'>>;
}

export interface TaskFilter {
  projectId?: Id;
  status?: TaskStatus;
  priority?: Priority;
  repositoryId?: Id;
  /** `human`, `unassigned`, or an agent session id. */
  assignee?: 'human' | 'unassigned' | Id;
  blockedOnly?: boolean;
  includeArchivedProjects?: boolean;
}

// ---- Attention ------------------------------------------------------------

export type AttentionReason =
  | { kind: 'awaiting_review' }
  | { kind: 'blocked' }
  | { kind: 'overdue'; days: number }
  | { kind: 'urgent' }
  | { kind: 'due_soon'; days: number }
  | { kind: 'high_priority' };

export interface PriorityItem {
  task: Task;
  projectName: string;
  score: number;
  reasons: AttentionReason[];
}

// ---- Agents ---------------------------------------------------------------

export type SessionState = 'idle' | 'working' | 'blocked' | 'awaiting_review' | 'completed' | 'stale' | 'ended';

export interface AgentSession {
  id: Id;
  projectId: Id;
  agentName: string;
  clientName: string;
  repositoryId: Id | null;
  workingDirectory: string | null;
  taskId: Id | null;
  taskDisplayId: string | null;
  intendedScope: string;
  /** Derived: what the agent reported, or `stale` when it has gone quiet. */
  state: SessionState;
  statusNote: string;
  scopes: string[];
  startedAt: Timestamp;
  lastSeenAt: Timestamp;
  endedAt: Timestamp | null;
}

export interface ScopeOverlap {
  firstSessionId: Id;
  secondSessionId: Id;
  path: string;
  certainty: 'declared' | 'possible';
}

export interface AgentCredential {
  id: Id;
  label: string;
  tokenHint: string;
  access: 'read_only' | 'standard';
  /** `null` means every project in the workspace. */
  projectIds: Id[] | null;
  createdAt: Timestamp;
  lastUsedAt: Timestamp | null;
  revokedAt: Timestamp | null;
}

// ---- Context --------------------------------------------------------------

export const CONTEXT_CATEGORIES = ['persistent', 'working', 'historical'] as const;
export type ContextCategory = (typeof CONTEXT_CATEGORIES)[number];

export interface ContextRecord {
  id: Id;
  projectId: Id;
  category: ContextCategory;
  kind: string;
  title: string;
  body: string;
  contentHash: string;
  createdBy: ActorKind;
  version: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/**
 * A Markdown file in a linked repository, shown on the Context tab. The file on disk is
 * the document: Prodometer keeps only where it is and what it last saw (the
 * `context_document` table), never a copy to edit.
 */
export interface ContextDocument {
  id: Id;
  projectId: Id;
  repositoryId: Id;
  repositoryName: string;
  /** Repository-relative, forward slashes. */
  path: string;
  /** `agents_md` for an instruction file at the repository root (AGENTS.md, CLAUDE.md). */
  kind: 'agents_md' | 'document';
  /** Shown because of where it is (instruction file, README.md, docs/), not because it was added by hand. */
  automatic: boolean;
  isMissing: boolean;
  size: number | null;
  /** When the file last changed on disk. */
  modifiedAt: Timestamp | null;
  lastCheckedAt: Timestamp | null;
  /** Read from the file when the list was made; null when it was not read (missing, or no dev server). */
  outline: DocumentOutline | null;
}

/** The shape of a Markdown file, for showing it as a page. Read from the file each time; never stored. */
export interface DocumentOutline {
  /** The first level-one heading, as plain text. */
  title: string | null;
  /** The first paragraph of running text, shortened. */
  summary: string | null;
  /** The level-two headings, in order (the first few). */
  headings: string[];
  /** Other Markdown files in the same repository that this one links to or names, repository-relative. */
  links: string[];
}

/** The text of a repository document, as it is on disk now. */
export interface ContextDocumentContent {
  document: ContextDocument;
  /** The file's text with LF line endings. Saving restores the file's own line endings. */
  content: string;
  /** Hash of the file's bytes; a save must name it, so a change made elsewhere is never overwritten. */
  hash: string;
  lineEndings: 'lf' | 'crlf';
}

export type ProposalStatus ='pending' | 'approved' | 'rejected' | 'conflicted' | 'withdrawn';

export interface ContextProposal {
  id: Id;
  projectId: Id;
  target: { kind: 'record'; recordId: Id; title: string } | { kind: 'new_record'; title: string } | { kind: 'document'; path: string };
  proposedContent: string;
  /** What the target contained when the agent made the proposal. */
  baseContent: string;
  /** What the target contains now. Differs from `baseContent` when there is a conflict. */
  currentContent: string;
  hasConflict: boolean;
  rationale: string;
  status: ProposalStatus;
  proposedBy: string;
  decisionNote: string | null;
  createdAt: Timestamp;
  decidedAt: Timestamp | null;
}

// ---- Activity and Inbox ---------------------------------------------------

export interface ActivityEvent {
  id: Id;
  occurredAt: Timestamp;
  eventType: string;
  source: ActorKind;
  actorLabel: string;
  projectId: Id | null;
  entityKind: string | null;
  entityId: Id | null;
  description: string;
}

export interface ActivityFilter {
  projectId?: Id;
  source?: ActorKind;
  eventTypePrefix?: string;
  from?: IsoDate;
  to?: IsoDate;
}

export interface Page<T> {
  items: T[];
  /** Pass back to fetch the next page; `null` when there is no more. */
  nextCursor: string | null;
}

export type NotificationKind =
  | 'context_approval'
  | 'task_review'
  | 'agent_blocker'
  | 'stale_claim'
  | 'scope_overlap'
  | 'deadline'
  | 'integration_problem'
  | 'github'
  | 'document_changed'
  | 'manual_request';

export interface Notification {
  id: Id;
  kind: NotificationKind;
  severity: 'info' | 'attention' | 'urgent';
  title: string;
  body: string;
  projectId: Id | null;
  entityKind: string | null;
  entityId: Id | null;
  isRead: boolean;
  state: 'open' | 'resolved' | 'dismissed';
  createdAt: Timestamp;
}

// ---- Communications -------------------------------------------------------

export const CHANNELS = ['in_person', 'email', 'chat', 'phone', 'meeting', 'other'] as const;
export type Channel = (typeof CHANNELS)[number];

export interface Communication {
  id: Id;
  projectId: Id | null;
  channel: Channel;
  counterpart: string;
  subject: string;
  body: string;
  occurredAt: Timestamp;
  isRequest: boolean;
  status: 'open' | 'converted' | 'archived';
  taskIds: Id[];
  createdAt: Timestamp;
}

// ---- Business value -------------------------------------------------------

export const VALUE_CATEGORIES = [
  'vendor_quote',
  'recurring_vendor_cost',
  'implementation_cost',
  'internal_maintenance_cost',
  'actual_internal_expense',
  'cost_avoidance',
  'savings',
  'revenue',
  'hours_saved',
  'operational_improvement',
] as const;
export type ValueCategory = (typeof VALUE_CATEGORIES)[number];
export type Certainty = 'projected' | 'verified';
export type Cadence = 'one_time' | 'monthly' | 'annual';

export interface ValueEntry {
  id: Id;
  projectId: Id;
  category: ValueCategory;
  certainty: Certainty;
  label: string;
  /** Minor units (cents). `null` for hours and qualitative entries. */
  amountMinor: number | null;
  currency: string;
  hoursHundredths: number | null;
  cadence: Cadence;
  escalationBps: number;
  periodStart: IsoDate | null;
  periodEnd: IsoDate | null;
  assumptions: string;
  source: string;
  evidence: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ByCertainty {
  projected: number;
  verified: number;
}

export interface CurrencySummary {
  savings: ByCertainty;
  costAvoidance: ByCertainty;
  revenue: ByCertainty;
  costs: ByCertainty;
  /** What buying instead would cost. A comparison, never a saving. */
  vendorReference: number;
  projectedBenefit: number;
  verifiedBenefit: number;
}

export interface ValueSummary {
  horizon: { start: IsoDate; end: IsoDate };
  byCurrency: Record<string, CurrencySummary>;
  hoursSavedHundredths: ByCertainty;
  operationalImprovements: number;
  entryCount: number;
}

// ---- Overview -------------------------------------------------------------

export interface Overview {
  projects: ProjectSummary[];
  priorities: PriorityItem[];
  notifications: Notification[];
  openNotificationCount: number;
  agents: Array<AgentSession & { projectName: string }>;
  recentActivity: ActivityEvent[];
  value: ValueSummary;
}

// ---- Progress reports -----------------------------------------------------

/**
 * What to report on. The interface turns the chosen dates into `from` and `to` (unix
 * milliseconds, both included) using the time zone in Settings; the core has none of its own.
 */
export interface ReportRequest {
  start: IsoDate;
  end: IsoDate;
  from: Timestamp;
  to: Timestamp;
  /** One project, or every project with something to report when null. */
  projectId: Id | null;
}

export const OTHER_WORK_KINDS = ['tasks_created', 'context_edited', 'proposals_decided', 'requests_recorded'] as const;
export type OtherWorkKind = (typeof OTHER_WORK_KINDS)[number];

/** What the person did between two dates. Only their own actions are counted. */
export interface ProgressReport {
  start: IsoDate;
  end: IsoDate;
  from: Timestamp;
  /** The end of the span counted: the end of the last day, or now when that is sooner. */
  to: Timestamp;
  generatedAt: Timestamp;
  projects: ReportProject[];
  tasksCompleted: number;
  milestonesCompleted: number;
  /** Repositories with at least one task completed in the period. */
  repositoriesWithWork: number;
}

export interface ReportProject {
  id: Id;
  key: string;
  name: string;
  status: ProjectStatus;
  /** Progress as it stands now, with how it was produced. Not a figure for the period. */
  progress: Progress;
  milestones: ReportMilestone[];
  /** Every repository of the project, then tasks tied to none when there are any. */
  repositories: ReportRepository[];
  /** Counts of other work, in OTHER_WORK_KINDS order, only those above zero. */
  otherWork: Array<{ kind: OtherWorkKind; count: number }>;
}

export interface ReportMilestone {
  id: Id;
  title: string;
  completedAt: Timestamp;
  /** Reopened since, so it is not complete now. */
  reopened: boolean;
}

export interface ReportRepository {
  /** null for the tasks tied to no repository. */
  id: Id | null;
  name: string | null;
  remoteUrl: string | null;
  tasks: ReportTask[];
}

export interface ReportTask {
  id: Id;
  displayId: string;
  title: string;
  priority: Priority;
  /** The last time the person completed it within the period. */
  completedAt: Timestamp;
  /** Moved out of Done since, so it is not done now. */
  reopened: boolean;
  links: TaskLink[];
}

// ---- Search ---------------------------------------------------------------

export type SearchKind = 'project' | 'task' | 'communication' | 'context';

/** One thing that matched a search. */
export interface SearchResult {
  kind: SearchKind;
  id: Id;
  /** The project it belongs to; null for a communication not filed under a project. */
  projectId: Id | null;
  projectName: string | null;
  /** A task's identifier (`ATLAS-12`) or a project's key (`ATLAS`); otherwise null. */
  displayId: string | null;
  title: string;
  /** Where the words were found when that was not the title, otherwise the start of the text. One line. */
  excerpt: string;
}

// ---- Capabilities ---------------------------------------------------------

/** What the connected backend can do. The interface hides or explains what is missing. */
export interface Capabilities {
  backend: 'browser-preview' | 'desktop';
  localGit: boolean;
  /** Whether pull requests can be read from GitHub (with the GitHub CLI, once turned on in Settings). */
  github: boolean;
  mcp: boolean;
  repositoryFiles: boolean;
  /** Whether `repositoryDiff` and `taskChanges` can read a linked folder with Git. */
  repositoryDiff: boolean;
  /** Whether `pickFolder` can show the computer's own folder window. */
  folderPicker: boolean;
  /** Where this backend keeps its data, as a path the person can find, or null if it is not a folder (browser local storage). */
  dataLocation: string | null;
  /** The MCP endpoint agents connect to, such as http://127.0.0.1:7319/mcp, while it listens. */
  mcpEndpoint?: string | null;
  /** Why the MCP endpoint is not listening, when it tried and failed. */
  mcpProblem?: string | null;
}
