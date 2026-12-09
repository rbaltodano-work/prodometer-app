// Shapes that cross the boundary between the interface and the backend.
//
// These are written by hand for now and mirror the database schema in
// crates/houston-core/migrations. Once the Rust services exist they will be generated
// from the Rust types, and this file will be replaced by the generated one.

export type Id = string;
/** Unix epoch milliseconds, UTC. */
export type Timestamp = number;
/** Calendar date, `YYYY-MM-DD`. */
export type IsoDate = string;

export type ActorKind = 'human' | 'agent' | 'integration' | 'system';

// ---- Workspaces -----------------------------------------------------------

export interface Workspace {
  id: Id;
  name: string;
  createdAt: Timestamp;
  archivedAt: Timestamp | null;
}

// ---- Projects -------------------------------------------------------------

export const PROJECT_STATUSES = ['planning', 'active', 'on_hold', 'maintenance', 'completed', 'archived'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const PROGRESS_METHODS = ['manual', 'milestones', 'tasks'] as const;
export type ProgressMethod = (typeof PROGRESS_METHODS)[number];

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

export type ProposalStatus = 'pending' | 'approved' | 'rejected' | 'conflicted' | 'withdrawn';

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

// ---- Capabilities ---------------------------------------------------------

/** What the connected backend can do. The interface hides or explains what is missing. */
export interface Capabilities {
  backend: 'browser-preview' | 'desktop';
  localGit: boolean;
  github: boolean;
  mcp: boolean;
  repositoryFiles: boolean;
}
