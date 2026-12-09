// The one interface the user interface depends on.
//
// Components never import Tauri or a storage API. They call a HoustonClient. Today the
// only implementation is the in-browser stand-in (services/memory). The desktop build
// will supply one that forwards each call to the Rust core, and a hosted build could
// supply one that speaks HTTP. Every method is asynchronous for that reason.
//
// The caller is always the human at the application. Agent operations arrive through
// MCP, not through this interface.

import type {
  ActivityEvent,
  ActivityFilter,
  AgentCredential,
  AgentSession,
  Cadence,
  Capabilities,
  Certainty,
  Channel,
  ChecklistItem,
  Communication,
  ContextCategory,
  ContextProposal,
  ContextRecord,
  Id,
  IsoDate,
  Milestone,
  Notification,
  Overview,
  Page,
  Priority,
  ProgressMethod,
  ProjectDetail,
  ProjectStatus,
  ProjectSummary,
  Repository,
  ScopeOverlap,
  Task,
  TaskDetail,
  TaskFilter,
  TaskStatus,
  ValueCategory,
  ValueEntry,
  ValueSummary,
  Workspace,
} from '../domain/types';

export type ErrorCode = 'forbidden' | 'invalid_state' | 'invalid_input' | 'not_found' | 'conflict' | 'unavailable';

/** Every refusal from the backend is one of these, with a message fit to show the user. */
export class HoustonError extends Error {
  readonly code: ErrorCode;
  readonly field: string | undefined;

  constructor(code: ErrorCode, message: string, field?: string) {
    super(message);
    this.name = 'HoustonError';
    this.code = code;
    this.field = field;
  }
}

export interface ProjectInput {
  name: string;
  key: string;
  description?: string;
  businessPurpose?: string;
  status?: ProjectStatus;
  priority?: Priority;
  startDate?: IsoDate | null;
  targetDate?: IsoDate | null;
  progressMethod?: ProgressMethod;
  manualProgressPct?: number | null;
}

export interface RepositoryInput {
  name: string;
  role?: string;
  localPath?: string | null;
  remoteUrl?: string | null;
}

export interface MilestoneInput {
  title: string;
  description?: string;
  targetDate?: IsoDate | null;
  weight?: number;
}

export interface TaskInput {
  projectId: Id;
  title: string;
  description?: string;
  acceptanceCriteria?: string;
  status?: Exclude<TaskStatus, 'done' | 'in_review'>;
  priority?: Priority;
  dueDate?: IsoDate | null;
  repositoryId?: Id | null;
  milestoneId?: Id | null;
}

export type TaskPatch = Partial<Omit<TaskInput, 'projectId' | 'status'>>;

/**
 * Where a task lands in a column: directly below `aboveTaskId` and directly above
 * `belowTaskId`. Either may be absent; with neither, the task goes to the end.
 */
export interface TaskPlacement {
  status: TaskStatus;
  aboveTaskId?: Id | null;
  belowTaskId?: Id | null;
}

export interface CommunicationInput {
  projectId?: Id | null;
  channel: Channel;
  counterpart?: string;
  subject: string;
  body?: string;
  occurredAt?: number;
  isRequest?: boolean;
}

export interface ValueEntryInput {
  projectId: Id;
  category: ValueCategory;
  certainty: Certainty;
  label: string;
  amountMinor?: number | null;
  currency?: string;
  hoursHundredths?: number | null;
  cadence?: Cadence;
  escalationBps?: number;
  periodStart?: IsoDate | null;
  periodEnd?: IsoDate | null;
  assumptions?: string;
  source?: string;
  evidence?: string;
}

export interface ContextRecordInput {
  projectId: Id;
  category: ContextCategory;
  kind?: string;
  title: string;
  body: string;
}

export interface CredentialInput {
  label: string;
  access: 'read_only' | 'standard';
  projectIds: Id[] | null;
}

export interface HoustonClient {
  capabilities(): Promise<Capabilities>;

  // Workspaces
  listWorkspaces(): Promise<{ workspaces: Workspace[]; activeId: Id }>;
  createWorkspace(name: string): Promise<Workspace>;
  renameWorkspace(id: Id, name: string): Promise<Workspace>;
  archiveWorkspace(id: Id): Promise<void>;
  restoreWorkspace(id: Id): Promise<void>;
  switchWorkspace(id: Id): Promise<void>;

  // Overview
  getOverview(): Promise<Overview>;

  // Projects
  listProjects(options?: { includeArchived?: boolean }): Promise<ProjectSummary[]>;
  getProject(id: Id): Promise<ProjectDetail>;
  createProject(input: ProjectInput): Promise<ProjectDetail>;
  updateProject(id: Id, patch: Partial<ProjectInput>, expectedVersion?: number): Promise<ProjectDetail>;
  /** Permanently removes the project and everything in it. The caller must confirm first. */
  deleteProject(id: Id, confirmName: string): Promise<void>;
  addRepository(projectId: Id, input: RepositoryInput): Promise<Repository>;
  removeRepository(id: Id): Promise<void>;
  addMilestone(projectId: Id, input: MilestoneInput): Promise<Milestone>;
  updateMilestone(id: Id, patch: Partial<MilestoneInput>): Promise<Milestone>;
  setMilestoneCompleted(id: Id, completed: boolean): Promise<Milestone>;
  removeMilestone(id: Id): Promise<void>;

  // Tasks
  listTasks(filter?: TaskFilter): Promise<Task[]>;
  getTask(id: Id): Promise<TaskDetail>;
  createTask(input: TaskInput): Promise<Task>;
  updateTask(id: Id, patch: TaskPatch, expectedVersion?: number): Promise<Task>;
  moveTask(id: Id, placement: TaskPlacement): Promise<Task>;
  setTaskBlocked(id: Id, reason: string | null): Promise<Task>;
  assignTaskToMe(id: Id): Promise<Task>;
  releaseTask(id: Id): Promise<Task>;
  decideReview(id: Id, decision: 'approve' | 'request_changes', note?: string): Promise<Task>;
  deleteTask(id: Id): Promise<void>;
  addChecklistItem(taskId: Id, text: string): Promise<ChecklistItem>;
  setChecklistItemDone(id: Id, done: boolean): Promise<ChecklistItem>;
  removeChecklistItem(id: Id): Promise<void>;
  addComment(taskId: Id, body: string): Promise<void>;
  addDependency(taskId: Id, dependsOnTaskId: Id): Promise<void>;
  removeDependency(taskId: Id, dependsOnTaskId: Id): Promise<void>;
  linkCommit(taskId: Id, sha: string, title?: string): Promise<void>;
  linkPullRequest(taskId: Id, url: string, title?: string): Promise<void>;
  removeLink(id: Id): Promise<void>;

  // Activity and Inbox
  listActivity(filter?: ActivityFilter, cursor?: string | null, limit?: number): Promise<Page<ActivityEvent>>;
  listNotifications(options?: { includeClosed?: boolean }): Promise<Notification[]>;
  markNotificationRead(id: Id, read: boolean): Promise<void>;
  closeNotification(id: Id, state: 'resolved' | 'dismissed'): Promise<void>;

  // Communications
  listCommunications(projectId?: Id): Promise<Communication[]>;
  createCommunication(input: CommunicationInput): Promise<Communication>;
  archiveCommunication(id: Id): Promise<void>;
  convertCommunicationToTask(id: Id, input: TaskInput): Promise<Task>;

  // Business value
  listValueEntries(projectId: Id): Promise<ValueEntry[]>;
  createValueEntry(input: ValueEntryInput): Promise<ValueEntry>;
  updateValueEntry(id: Id, patch: Partial<ValueEntryInput>): Promise<ValueEntry>;
  deleteValueEntry(id: Id): Promise<void>;
  getValueSummary(options: { projectId?: Id; start: IsoDate; end: IsoDate }): Promise<ValueSummary>;

  // Context
  listContextRecords(projectId: Id): Promise<ContextRecord[]>;
  createContextRecord(input: ContextRecordInput): Promise<ContextRecord>;
  updateContextRecord(id: Id, patch: { title?: string; body?: string }, expectedVersion: number): Promise<ContextRecord>;
  listProposals(options?: { projectId?: Id; status?: ContextProposal['status'] }): Promise<ContextProposal[]>;
  decideProposal(id: Id, decision: 'approve' | 'reject', options?: { editedContent?: string; note?: string }): Promise<ContextProposal>;

  // Agents
  listAgentSessions(projectId?: Id): Promise<AgentSession[]>;
  listScopeOverlaps(projectId: Id): Promise<ScopeOverlap[]>;
  endAgentSession(id: Id, releaseTasks: boolean): Promise<void>;
  listCredentials(): Promise<AgentCredential[]>;
  createCredential(input: CredentialInput): Promise<{ credential: AgentCredential; token: string }>;
  revokeCredential(id: Id): Promise<void>;
}
