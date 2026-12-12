// The one interface the user interface depends on.
//
// Components never import Tauri or a storage API. They call a ProdometerClient. Today the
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
  CommentAnchor,
  Communication,
  ContextCategory,
  ContextDocument,
  ContextDocumentContent,
  ContextProposal,
  ContextRecord,
  DiffRequest,
  GithubSettings,
  Id,
  IsoDate,
  Milestone,
  Notification,
  Overview,
  Page,
  Priority,
  ProgressMethod,
  ProgressReport,
  ProjectColor,
  ProjectDetail,
  ProjectStatus,
  ProjectSummary,
  PullRequestStatus,
  Repository,
  RepositoryDiff,
  RepositoryStatus,
  ReportRequest,
  ScopeOverlap,
  SearchResult,
  Task,
  TaskChanges,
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
export class ProdometerError extends Error {
  readonly code: ErrorCode;
  readonly field: string | undefined;

  constructor(code: ErrorCode, message: string, field?: string) {
    super(message);
    this.name = 'ProdometerError';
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
  /** The folder icon's colour; a new project is blue. */
  color?: ProjectColor;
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

export interface ProdometerClient {
  capabilities(): Promise<Capabilities>;
  /**
   * Shows the computer's own "choose a folder" window and resolves to the full path chosen,
   * or null when the person cancels. Only when `capabilities().folderPicker` is true; it
   * starts at `start` when that is a full path. It reads nothing from the folder.
   */
  pickFolder(start?: string): Promise<string | null>;

  // Workspaces
  listWorkspaces(): Promise<{ workspaces: Workspace[]; activeId: Id }>;
  createWorkspace(name: string): Promise<Workspace>;
  renameWorkspace(id: Id, name: string): Promise<Workspace>;
  /** Chooses the workspace's icon; `icon` is one of `WORKSPACE_ICON_NAMES`. */
  setWorkspaceIcon(id: Id, icon: string): Promise<Workspace>;
  /** Chooses the colour the workspace's icon is drawn in; `color` is one of `PROJECT_COLORS`. */
  setWorkspaceColor(id: Id, color: string): Promise<Workspace>;
  archiveWorkspace(id: Id): Promise<void>;
  /**
   * Deletes a workspace and everything in it for good. `confirmName` must be the workspace's
   * name, typed exactly. The only open workspace cannot be removed.
   */
  removeWorkspace(id: Id, confirmName: string): Promise<void>;
  restoreWorkspace(id: Id): Promise<void>;
  switchWorkspace(id: Id): Promise<void>;

  // Overview
  getOverview(): Promise<Overview>;

  // Search
  /**
   * Projects, tasks, communications and context records whose text contains every word
   * of `text`, case ignored, best matches first. Archived things are included. Empty text
   * finds nothing.
   */
  search(text: string, limit?: number): Promise<SearchResult[]>;

  // Projects
  listProjects(options?: { includeArchived?: boolean }): Promise<ProjectSummary[]>;
  getProject(id: Id): Promise<ProjectDetail>;
  createProject(input: ProjectInput): Promise<ProjectDetail>;
  updateProject(id: Id, patch: Partial<ProjectInput>, expectedVersion?: number): Promise<ProjectDetail>;
  /** Permanently removes the project and everything in it. The caller must confirm first. */
  deleteProject(id: Id, confirmName: string): Promise<void>;
  addRepository(projectId: Id, input: RepositoryInput): Promise<Repository>;
  removeRepository(id: Id): Promise<void>;
  /**
   * Reads the linked folder with Git: branch, upstream, recent commits and uncommitted
   * changes. Read-only, read fresh on every call, never stored. A folder that cannot be
   * read is an answer (its `state` says why), not a refusal.
   */
  repositoryStatus(id: Id): Promise<RepositoryStatus>;
  /**
   * The linked folder compared as `request.source` says (the upstream when left out): its
   * branch and staged changes against the upstream as Git last fetched it, its uncommitted
   * work, its branch since it left the default branch, or one commit. Read-only and never
   * stored; nothing is fetched. Only Git's built-in diff runs (no external diff tools, text
   * converters or filters). A repository that cannot be compared is an answer (its `state`
   * says why), not a refusal.
   */
  repositoryDiff(id: Id, request?: DiffRequest): Promise<RepositoryDiff>;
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

  // Reviewing a task's changes
  /**
   * The diff of each commit linked to the task, found in the project's linked repositories,
   * with the files the person has looked at, the files the agent asked them to look at
   * closely, and changed files outside the scope the agent declared. Read-only, read now.
   */
  taskChanges(taskId: Id, options?: { ignoreWhitespace?: boolean }): Promise<TaskChanges>;
  /** A comment on lines of a file in one of the task's linked commits. The agent reads it with the task. */
  addLineComment(taskId: Id, anchor: CommentAnchor, body: string): Promise<void>;
  /** Marks a file of one of the task's commits as looked at, or not. */
  setFileViewed(taskId: Id, commitSha: string, path: string, viewed: boolean): Promise<void>;
  /**
   * The state, review and checks of a pull request linked to a task, read now from GitHub
   * with the GitHub CLI. Only once turned on in Settings; until then the answer says it is off.
   */
  pullRequestStatus(linkId: Id): Promise<PullRequestStatus>;
  githubSettings(): Promise<GithubSettings>;
  /** Turns reading pull requests from GitHub on or off. Off by default. */
  setGithubEnabled(enabled: boolean): Promise<GithubSettings>;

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

  // Progress reports
  /**
   * What the person did between two dates: tasks and milestones they completed, by project
   * and repository, with counts of their other work. Only their own actions count; things
   * deleted since are left out, archived projects are not. A range running into the future
   * stops at now. Read-only.
   */
  progressReport(request: ReportRequest): Promise<ProgressReport>;

  // Context
  listContextRecords(projectId: Id): Promise<ContextRecord[]>;
  createContextRecord(input: ContextRecordInput): Promise<ContextRecord>;
  updateContextRecord(id: Id, patch: { title?: string; body?: string }, expectedVersion: number): Promise<ContextRecord>;
  /** Removes a persistent or working record. Historical records are never removed. */
  deleteContextRecord(id: Id): Promise<void>;

  // Repository documents: the Markdown files themselves, read from and written to disk.
  /**
   * The project's documents, after checking each linked repository on disk: instruction
   * files at the root (AGENTS.md, CLAUDE.md), README.md and everything under docs/ are
   * shown automatically, plus any file added by hand. A file that changed outside
   * Prodometer since it was last seen is recorded in the activity history.
   */
  listContextDocuments(projectId: Id): Promise<{ documents: ContextDocument[]; unreadable: Array<{ repositoryId: Id; repositoryName: string; reason: string }> }>;
  /** Markdown files in the project's repositories that are not shown yet, to add by hand. */
  listDocumentCandidates(projectId: Id): Promise<Array<{ repositoryId: Id; repositoryName: string; path: string }>>;
  addContextDocument(repositoryId: Id, path: string): Promise<ContextDocument>;
  /** Stops showing a document added by hand. The file is not touched. */
  removeContextDocument(id: Id): Promise<void>;
  readContextDocument(id: Id): Promise<ContextDocumentContent>;
  /**
   * Writes the file on disk. `expectedHash` is the hash from the read the edit started
   * from; if the file changed since, nothing is written and the error is a conflict.
   */
  saveContextDocument(id: Id, content: string, expectedHash: string): Promise<ContextDocumentContent>;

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
