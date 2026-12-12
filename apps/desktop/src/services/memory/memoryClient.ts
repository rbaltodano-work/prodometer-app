// In-browser stand-in for the Prodometer backend.
//
// It implements ProdometerClient against a key-value store (localStorage in the browser, a
// Map in tests) so the interface can be built and used before the Rust core and desktop
// shell exist. It is a development double, not the product's backend:
//
//   * it has no GitHub or MCP access, and says so through `capabilities()`; it reads Git
//     only through a `git` reader, which the dev server supplies (preview-git.mjs), and
//     Markdown files in linked repositories only through `documents` (preview-documents.mjs);
//   * each workspace is kept under its own storage key, mirroring one database file each;
//   * the rules it applies are ports of the Rust domain rules (see rules.ts).
//
// The `dev` member simulates things only agents can do, for sample data and tests.

import type {
  ActivityEvent,
  AgentCredential,
  AgentSession,
  Assignee,
  Capabilities,
  ChecklistItem,
  CommentAnchor,
  CommitChanges,
  Communication,
  ContextDocument,
  ContextDocumentContent,
  ContextProposal,
  ContextRecord,
  DiffRequest,
  DocumentOutline,
  GithubSettings,
  Id,
  IsoDate,
  Milestone,
  Notification,
  NotificationKind,
  OtherWorkKind,
  Overview,
  PriorityItem,
  ProgressReport,
  Project,
  ProjectDetail,
  ProjectSummary,
  PullRequestStatus,
  Repository,
  RepositoryDiff,
  RepositoryStatus,
  ReportMilestone,
  ReportProject,
  ReportRepository,
  ReportRequest,
  ReportTask,
  ReviewFocus,
  SearchKind,
  SearchResult,
  Task,
  TaskChanges,
  TaskComment,
  TaskDetail,
  TaskLink,
  TaskStatus,
  ValueEntry,
  ValueSummary,
  ProjectColor,
  Workspace,
  WorkspaceIconName,
} from '../../domain/types';
import { CHANNELS, CONTEXT_CATEGORIES, DIFF_SOURCES, OTHER_WORK_KINDS, PRIORITIES, PROGRESS_METHODS, PROJECT_COLORS, PROJECT_STATUSES, TASK_STATUSES, VALUE_CATEGORIES, WORKSPACE_ICON_NAMES } from '../../domain/types';
import { defaultWorkspaceIcon } from './workspaceIcon';
import { ProdometerError, type ProdometerClient, type ProjectInput, type TaskInput, type ValueEntryInput } from '../client';
import {
  assessAttention,
  checkPeriod,
  classifyEvent,
  compareAttention,
  computeProgress,
  daysUntil,
  deriveSessionState,
  findOverlaps,
  isActiveState,
  isValidDate,
  localDate,
  normalizeScope,
  outsideScopes,
  rankBetween,
  type DeclaredScope,
  summarizeValue,
  type ReportedStatus,
} from './rules';
import { folderDiff, type DiffReader } from './diffReader';
import type { FolderPicker } from './folderPicker';
import { folderStatus, type GitReader } from './gitReader';
import type { DocumentFileInfo, DocumentFiles } from './documentFiles';
import { excerpt, matchScore, type Searchable } from './search';

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function memoryStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

interface StoredSession {
  id: Id;
  projectId: Id;
  agentName: string;
  clientName: string;
  repositoryId: Id | null;
  workingDirectory: string | null;
  taskId: Id | null;
  intendedScope: string;
  reportedStatus: ReportedStatus;
  statusNote: string;
  scopes: string[];
  startedAt: number;
  lastSeenAt: number;
  endedAt: number | null;
}

interface StoredProposal {
  id: Id;
  projectId: Id;
  target: ContextProposal['target'];
  proposedContent: string;
  baseContent: string;
  rationale: string;
  status: ContextProposal['status'];
  proposedBy: string;
  decisionNote: string | null;
  createdAt: number;
  decidedAt: number | null;
}

type StoredTask = Omit<Task, 'displayId' | 'assignee'> & { assignee: { kind: 'human' } | { kind: 'agent'; sessionId: Id } | null };
type StoredNotification = Notification & { dedupeKey: string | null };
type StoredCommunication = Omit<Communication, 'taskIds'>;

interface WorkspaceData {
  projects: Project[];
  taskCounters: Record<Id, number>;
  repositories: Repository[];
  milestones: Milestone[];
  tasks: StoredTask[];
  checklist: ChecklistItem[];
  comments: TaskComment[];
  links: TaskLink[];
  dependencies: Array<{ taskId: Id; dependsOnTaskId: Id }>;
  contextRecords: ContextRecord[];
  /** Where each repository document is and what was last seen of it; never its text. */
  contextDocuments: StoredDocument[];
  proposals: StoredProposal[];
  sessions: StoredSession[];
  credentials: Array<AgentCredential & { tokenHash: string }>;
  activity: ActivityEvent[];
  notifications: StoredNotification[];
  communications: StoredCommunication[];
  communicationTasks: Array<{ communicationId: Id; taskId: Id }>;
  valueEntries: ValueEntry[];
  /** Files of a task's commits the person marked as looked at (task_file_viewed). */
  viewedFiles: Array<{ taskId: Id; commitSha: string; path: string; viewedAt: number }>;
  /** What the agent asked the reviewer to look at closely (task_review_focus), in order. */
  reviewFocus: Array<{ taskId: Id; path: string; note: string }>;
  /** When each task was last submitted for review (task.review_submitted_at). */
  reviewSubmittedAt: Record<Id, number>;
}

/** A workspace as saved: `icon` is the one chosen, or null while the name decides (see workspaceIcon.ts). */
type StoredWorkspace = Omit<Workspace, 'icon' | 'color'> & { icon: WorkspaceIconName | null; color: ProjectColor | null };

interface Registry {
  workspaces: StoredWorkspace[];
  activeId: Id;
}

const REGISTRY_KEY = 'prodometer.registry.v1';
const workspaceKey = (id: Id) => `prodometer.workspace.v1.${id}`;

/** A stored workspace as the interface sees it: with the icon that is chosen or else suits its name. */
const shown = (workspace: StoredWorkspace): Workspace => ({ ...workspace, icon: workspace.icon ?? defaultWorkspaceIcon(workspace.name) });

const emptyWorkspace = (): WorkspaceData => ({
  projects: [], taskCounters: {}, repositories: [], milestones: [], tasks: [], checklist: [], comments: [], links: [],
  dependencies: [], contextRecords: [], contextDocuments: [], proposals: [], sessions: [], credentials: [], activity: [], notifications: [],
  communications: [], communicationTasks: [], valueEntries: [], viewedFiles: [], reviewFocus: [], reviewSubmittedAt: {},
});

/** A row of `context_document`, plus the last-seen size and modification time for display. */
interface StoredDocument {
  id: Id;
  projectId: Id;
  repositoryId: Id;
  relativePath: string;
  kind: 'agents_md' | 'document';
  lastSeenHash: string | null;
  lastSeenSize: number | null;
  lastModifiedAt: number | null;
  lastCheckedAt: number | null;
  isMissing: boolean;
  createdAt: number;
  updatedAt: number;
}

/** Instruction files Prodometer recognises at a repository's root. */
const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md'];

/** Shown without being added: instruction files and README.md at the root, and everything under docs/. */
export function isAutomaticDocument(path: string): boolean {
  return INSTRUCTION_FILES.includes(path) || path === 'README.md' || path.startsWith('docs/');
}

/** A repository-relative Markdown path with forward slashes, or an invalid_input error. Mirrors the `context_document.relative_path` check. */
export function checkDocumentPath(path: string): string {
  const unified = path.trim().replaceAll('\\', '/');
  if (unified === '' || unified.startsWith('/') || unified.includes(':')) fail('invalid_input', 'Give a path inside the repository, such as docs/plan.md.', 'path');
  const segments = unified.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) fail('invalid_input', 'The path must not contain empty, "." or ".." parts.', 'path');
  if (!/\.md$/i.test(unified)) fail('invalid_input', 'Only Markdown (.md) files can be shown here.', 'path');
  return unified;
}

const documentKind = (path: string): StoredDocument['kind'] => (INSTRUCTION_FILES.includes(path) ? 'agents_md' : 'document');

const fail = (code: ProdometerError['code'], message: string, field?: string): never => {
  throw new ProdometerError(code, message, field);
};

const required = (value: string | undefined, field: string, label: string): string => {
  const trimmed = (value ?? '').trim();
  if (trimmed.length === 0) fail('invalid_input', `${label} is required.`, field);
  return trimmed;
};

const checkDate = (value: IsoDate | null | undefined, field: string, label: string): IsoDate | null => {
  if (value === null || value === undefined || value === '') return null;
  if (!isValidDate(value)) fail('invalid_input', `${label} must be a valid date.`, field);
  return value;
};

/** A focus path names a file, or a folder of files (review.rs `covers_path`). */
function coversPath(focus: string, path: string): boolean {
  const f = focus.toLowerCase();
  const p = path.toLowerCase();
  return p === f || p.startsWith(`${f}/`);
}

/** The files an agent asks the reviewer to look at (tasks.rs `check_focus`). */
function checkFocus(focus: ReviewFocus[]): ReviewFocus[] {
  if (focus.length > 50) fail('invalid_input', 'Name at most 50 files to look at closely.', 'look_closely');
  const checked: ReviewFocus[] = [];
  for (const item of focus) {
    let segments: string[];
    try {
      segments = normalizeScope(item.path);
    } catch {
      return fail('invalid_input', `"${item.path.trim()}" is not a path inside the repository.`, 'look_closely');
    }
    if (segments.length === 0) fail('invalid_input', 'Name a file or folder for each thing to look at closely.', 'look_closely');
    const note = (item.note ?? '').trim();
    if ([...note].length > 1000) fail('invalid_input', 'Keep each note to 1,000 characters.', 'look_closely');
    const path = segments.join('/');
    if (!checked.some((c) => c.path === path)) checked.push({ path, note });
  }
  return checked;
}

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T, field: string): T {
  if (value === undefined) return fallback;
  if (!(allowed as readonly string[]).includes(value)) fail('invalid_input', `Unknown value "${value}".`, field);
  return value as T;
}

/** Small non-cryptographic hash, enough to tell whether text changed. */
export function contentHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0') + text.length.toString(16);
}

const STATUS_LABEL: Record<TaskStatus, string> = {
  backlog: 'Backlog', todo: 'To Do', in_progress: 'In Progress', in_review: 'In Review', done: 'Done',
};

export interface MemoryClientOptions {
  store?: KeyValueStore;
  now?: () => number;
  newId?: () => Id;
  /** The folder the store writes to, when it is files on disk; reported by capabilities(). */
  dataLocation?: string | null;
  /** Reads linked folders with Git; without one, repositories cannot be read. */
  git?: GitReader | null;
  /** Reads and writes Markdown files in linked repositories; without one, none are shown. */
  documents?: DocumentFiles | null;
  /** Shows the computer's folder window (preview-folder.mjs); without one, there is no Browse button. */
  folders?: FolderPicker | null;
  /** Compares linked repositories with their upstream branch (preview-git.mjs); without one, no diff is shown. */
  diffs?: DiffReader | null;
}

export class MemoryClient implements ProdometerClient {
  private readonly store: KeyValueStore;
  private readonly now: () => number;
  private readonly newId: () => Id;
  private readonly dataLocation: string | null;
  private readonly git: GitReader | null;
  private readonly documents: DocumentFiles | null;
  private readonly folders: FolderPicker | null;
  private readonly diffs: DiffReader | null;
  private registry: Registry;
  private readonly cache = new Map<Id, WorkspaceData>();

  constructor(options: MemoryClientOptions = {}) {
    this.store = options.store ?? memoryStore();
    this.now = options.now ?? (() => Date.now());
    this.newId = options.newId ?? (() => crypto.randomUUID());
    this.dataLocation = options.dataLocation ?? null;
    this.git = options.git ?? null;
    this.documents = options.documents ?? null;
    this.folders = options.folders ?? null;
    this.diffs = options.diffs ?? null;
    this.registry = this.loadRegistry();
  }

  // ---- Storage ------------------------------------------------------------

  private loadRegistry(): Registry {
    const raw = this.store.getItem(REGISTRY_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Registry;
        if (Array.isArray(parsed.workspaces) && parsed.workspaces.some((w) => w.id === parsed.activeId)) {
          // Workspaces saved before icons existed have none chosen, as after registry migration 0002.
          for (const w of parsed.workspaces) {
            if (!(WORKSPACE_ICON_NAMES as readonly string[]).includes(w.icon as string)) w.icon = null;
            if (!(PROJECT_COLORS as readonly string[]).includes(w.color as string)) w.color = null;
          }
          return parsed;
        }
      } catch {
        // Fall through and start fresh; the unreadable value is left in place under its key.
      }
    }
    const first: StoredWorkspace = { id: this.newId(), name: 'Personal', icon: null, color: null, createdAt: this.now(), archivedAt: null };
    const registry = { workspaces: [first], activeId: first.id };
    this.store.setItem(REGISTRY_KEY, JSON.stringify(registry));
    return registry;
  }

  private saveRegistry(): void {
    this.store.setItem(REGISTRY_KEY, JSON.stringify(this.registry));
  }

  private data(id: Id = this.registry.activeId): WorkspaceData {
    let data = this.cache.get(id);
    if (!data) {
      const raw = this.store.getItem(workspaceKey(id));
      data = raw ? { ...emptyWorkspace(), ...(JSON.parse(raw) as Partial<WorkspaceData>) } : emptyWorkspace();
      // Projects saved before folder colours existed are blue, as migration 0002 makes them.
      for (const project of data.projects) project.color ??= 'blue';
      this.cache.set(id, data);
    }
    return data;
  }

  private commit(): void {
    const id = this.registry.activeId;
    this.syncNotifications();
    this.store.setItem(workspaceKey(id), JSON.stringify(this.data(id)));
  }

  // ---- Lookups ------------------------------------------------------------

  private project(id: Id): Project {
    return this.data().projects.find((p) => p.id === id) ?? fail('not_found', 'Project not found.');
  }

  private storedTask(id: Id): StoredTask {
    return this.data().tasks.find((t) => t.id === id) ?? fail('not_found', 'Task not found.');
  }

  private toTask(task: StoredTask): Task {
    const project = this.project(task.projectId);
    let assignee: Assignee | null = null;
    if (task.assignee?.kind === 'human') assignee = { kind: 'human' };
    else if (task.assignee?.kind === 'agent') {
      const sessionId = task.assignee.sessionId;
      const session = this.data().sessions.find((s) => s.id === sessionId);
      assignee = { kind: 'agent', sessionId, agentName: session?.agentName ?? 'Unknown agent' };
    }
    return { ...task, assignee, displayId: `${project.key}-${task.number}` };
  }

  private log(event: Omit<ActivityEvent, 'id' | 'occurredAt' | 'source' | 'actorLabel'> & Partial<Pick<ActivityEvent, 'source' | 'actorLabel'>>): void {
    this.data().activity.push({ id: this.newId(), occurredAt: this.now(), source: 'human', actorLabel: 'You', ...event });
  }

  private today(): IsoDate {
    return localDate(this.now());
  }

  private sessionView(session: StoredSession): AgentSession {
    const task = session.taskId ? this.data().tasks.find((t) => t.id === session.taskId) : undefined;
    const { reportedStatus, ...rest } = session;
    return {
      ...rest,
      state: deriveSessionState(reportedStatus, session.lastSeenAt, session.endedAt, this.now()),
      taskDisplayId: task ? this.toTask(task).displayId : null,
    };
  }

  // ---- Inbox synchronisation ---------------------------------------------

  /**
   * Notifications that follow directly from state (a task is in review, a task is blocked,
   * a deadline is near) are derived here, so they can never be out of step with the data.
   * A notification the user dismissed is not raised again for the same underlying item.
   */
  private syncNotifications(): void {
    const data = this.data();
    const today = this.today();
    const wanted = new Map<string, Omit<StoredNotification, 'id' | 'isRead' | 'state' | 'createdAt' | 'dedupeKey'>>();
    const want = (key: string, kind: NotificationKind, severity: Notification['severity'], title: string, body: string, projectId: Id | null, entityKind: string, entityId: Id) =>
      wanted.set(key, { kind, severity, title, body, projectId, entityKind, entityId });

    for (const stored of data.tasks) {
      if (stored.status === 'done') continue;
      const project = data.projects.find((p) => p.id === stored.projectId);
      if (!project || project.status === 'archived') continue;
      const task = this.toTask(stored);
      if (task.status === 'in_review') {
        want(`task_review:${task.id}`, 'task_review', 'attention', `Review ${task.displayId}: ${task.title}`, task.reviewSummary ?? 'Submitted for review.', task.projectId, 'task', task.id);
      }
      if (task.isBlocked) {
        want(`blocker:${task.id}`, 'agent_blocker', 'urgent', `Blocked: ${task.displayId} ${task.title}`, task.blockedReason ?? '', task.projectId, 'task', task.id);
      }
      if (task.dueDate) {
        const days = daysUntil(today, task.dueDate);
        if (days < 0) {
          want(`deadline:${task.id}:${task.dueDate}`, 'deadline', 'urgent', `Overdue: ${task.displayId} ${task.title}`, `Was due ${task.dueDate}.`, task.projectId, 'task', task.id);
        } else if (days <= 3) {
          want(`deadline:${task.id}:${task.dueDate}`, 'deadline', 'attention', `Due ${days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`}: ${task.displayId} ${task.title}`, `Due ${task.dueDate}.`, task.projectId, 'task', task.id);
        }
      }
      if (task.assignee?.kind === 'agent') {
        const sessionId = task.assignee.sessionId;
        const session = data.sessions.find((s) => s.id === sessionId);
        const state = session ? this.sessionView(session).state : 'ended';
        if (state === 'stale' || state === 'ended') {
          want(`stale_claim:${task.id}`, 'stale_claim', 'attention', `${task.displayId} is held by a session that has gone quiet`, `${task.assignee.agentName} is ${state}. Release the task to make it available again.`, task.projectId, 'task', task.id);
        }
      }
    }
    for (const proposal of data.proposals) {
      if (proposal.status !== 'pending') continue;
      const what = proposal.target.kind === 'document' ? proposal.target.path : proposal.target.title;
      want(`proposal:${proposal.id}`, 'context_approval', 'attention', `Approve change to ${what}`, `Proposed by ${proposal.proposedBy}.`, proposal.projectId, 'proposal', proposal.id);
    }
    for (const comm of data.communications) {
      if (comm.isRequest && comm.status === 'open') {
        want(`request:${comm.id}`, 'manual_request', 'attention', `Request: ${comm.subject}`, comm.counterpart ? `From ${comm.counterpart}.` : '', comm.projectId, 'communication', comm.id);
      }
    }

    const now = this.now();
    for (const n of data.notifications) {
      if (n.dedupeKey === null || n.state !== 'open') continue;
      const current = wanted.get(n.dedupeKey);
      if (!current) {
        n.state = 'resolved';
      } else {
        Object.assign(n, current);
      }
    }
    for (const [key, fields] of wanted) {
      const existing = data.notifications.some((n) => n.dedupeKey === key && (n.state === 'open' || n.state === 'dismissed'));
      if (!existing) data.notifications.push({ id: this.newId(), isRead: false, state: 'open', createdAt: now, dedupeKey: key, ...fields });
    }
  }

  // ---- Capabilities -------------------------------------------------------

  async capabilities(): Promise<Capabilities> {
    return { backend: 'browser-preview', localGit: this.git !== null, github: false, mcp: false, repositoryFiles: this.documents !== null, repositoryDiff: this.diffs !== null, folderPicker: this.folders !== null, dataLocation: this.dataLocation };
  }

  async pickFolder(start?: string): Promise<string | null> {
    const folders = this.folders ?? fail('unavailable', 'Choosing a folder needs the dev server or the desktop app. Type the folder’s full path instead.');
    return folders.pick(start);
  }

  // ---- Workspaces ---------------------------------------------------------

  async listWorkspaces() {
    return { workspaces: this.registry.workspaces.map(shown), activeId: this.registry.activeId };
  }

  private checkWorkspaceName(name: string, exceptId?: Id): string {
    const trimmed = required(name, 'name', 'Workspace name');
    const clash = this.registry.workspaces.some(
      (w) => w.id !== exceptId && w.archivedAt === null && w.name.toLowerCase() === trimmed.toLowerCase(),
    );
    if (clash) fail('conflict', `A workspace named "${trimmed}" already exists.`, 'name');
    return trimmed;
  }

  async createWorkspace(name: string): Promise<Workspace> {
    const workspace: StoredWorkspace = { id: this.newId(), name: this.checkWorkspaceName(name), icon: null, color: null, createdAt: this.now(), archivedAt: null };
    this.registry.workspaces.push(workspace);
    this.saveRegistry();
    return shown(workspace);
  }

  private workspace(id: Id): StoredWorkspace {
    return this.registry.workspaces.find((w) => w.id === id) ?? fail('not_found', 'Workspace not found.');
  }

  async renameWorkspace(id: Id, name: string): Promise<Workspace> {
    const workspace = this.workspace(id);
    workspace.name = this.checkWorkspaceName(name, id);
    this.saveRegistry();
    return shown(workspace);
  }

  async setWorkspaceIcon(id: Id, icon: string): Promise<Workspace> {
    const workspace = this.workspace(id);
    if (!(WORKSPACE_ICON_NAMES as readonly string[]).includes(icon)) fail('invalid_input', `Unknown value "${icon}".`, 'icon');
    workspace.icon = icon as WorkspaceIconName;
    this.saveRegistry();
    return shown(workspace);
  }

  async setWorkspaceColor(id: Id, color: string): Promise<Workspace> {
    const workspace = this.workspace(id);
    if (!(PROJECT_COLORS as readonly string[]).includes(color)) fail('invalid_input', `Unknown value "${color}".`, 'color');
    workspace.color = color as ProjectColor;
    this.saveRegistry();
    return shown(workspace);
  }

  async archiveWorkspace(id: Id): Promise<void> {
    const workspace = this.workspace(id);
    const others = this.registry.workspaces.filter((w) => w.id !== id && w.archivedAt === null);
    if (others.length === 0) fail('invalid_state', 'The only workspace cannot be archived. Create another one first.');
    workspace.archivedAt = this.now();
    if (this.registry.activeId === id) this.registry.activeId = others[0]!.id;
    this.saveRegistry();
  }

  async removeWorkspace(id: Id, confirmName: string): Promise<void> {
    const workspace = this.workspace(id);
    if (confirmName !== workspace.name) fail('invalid_input', 'Type the workspace name exactly to confirm removing it.', 'confirmName');
    const others = this.registry.workspaces.filter((w) => w.id !== id && w.archivedAt === null);
    if (others.length === 0) fail('invalid_state', 'The only workspace cannot be removed. Create another one first.');
    this.registry.workspaces = this.registry.workspaces.filter((w) => w.id !== id);
    if (this.registry.activeId === id) this.registry.activeId = others[0]!.id;
    this.cache.delete(id);
    this.store.removeItem(workspaceKey(id));
    this.saveRegistry();
  }

  async restoreWorkspace(id: Id): Promise<void> {
    const workspace = this.workspace(id);
    this.checkWorkspaceName(workspace.name, id);
    workspace.archivedAt = null;
    this.saveRegistry();
  }

  async switchWorkspace(id: Id): Promise<void> {
    const workspace = this.workspace(id);
    if (workspace.archivedAt !== null) fail('invalid_state', 'Restore this workspace before opening it.');
    this.registry.activeId = id;
    this.saveRegistry();
  }

  // ---- Projects -----------------------------------------------------------

  private summary(project: Project): ProjectSummary {
    const data = this.data();
    const tasks = data.tasks.filter((t) => t.projectId === project.id);
    const milestones = data.milestones.filter((m) => m.projectId === project.id);
    const progress = computeProgress(project.progressMethod, {
      manualPercent: project.manualProgressPct,
      milestones: milestones.map((m) => ({ weight: m.weight, completed: m.completedAt !== null })),
      tasksTotal: tasks.length,
      tasksDone: tasks.filter((t) => t.status === 'done').length,
    });
    const open = tasks.filter((t) => t.status !== 'done');
    const upcoming = milestones
      .filter((m) => m.completedAt === null)
      .sort((a, b) => (a.targetDate ?? '9999').localeCompare(b.targetDate ?? '9999') || a.createdAt - b.createdAt);
    const lastActivity = data.activity.filter((e) => e.projectId === project.id).reduce((max, e) => Math.max(max, e.occurredAt), 0);
    return {
      project: { ...project },
      progress,
      openTasks: open.length,
      inReview: open.filter((t) => t.status === 'in_review').length,
      blocked: open.filter((t) => t.isBlocked).length,
      overdue: open.filter((t) => t.dueDate !== null && t.dueDate < this.today()).length,
      activeAgents: data.sessions.filter((s) => s.projectId === project.id && isActiveState(this.sessionView(s).state)).length,
      repositoryCount: data.repositories.filter((r) => r.projectId === project.id).length,
      nextMilestone: upcoming[0] ? { ...upcoming[0] } : null,
      lastActivityAt: lastActivity || null,
    };
  }

  private detail(project: Project): ProjectDetail {
    const data = this.data();
    return {
      ...this.summary(project),
      repositories: data.repositories.filter((r) => r.projectId === project.id).map((r) => ({ ...r })),
      milestones: data.milestones
        .filter((m) => m.projectId === project.id)
        .sort((a, b) => (a.targetDate ?? '9999').localeCompare(b.targetDate ?? '9999') || a.createdAt - b.createdAt)
        .map((m) => ({ ...m })),
    };
  }

  async listProjects(options: { includeArchived?: boolean } = {}): Promise<ProjectSummary[]> {
    return this.data()
      .projects.filter((p) => options.includeArchived || p.status !== 'archived')
      .sort((a, b) => PROJECT_STATUSES.indexOf(a.status) - PROJECT_STATUSES.indexOf(b.status) || a.name.localeCompare(b.name))
      .map((p) => this.summary(p));
  }

  async getProject(id: Id): Promise<ProjectDetail> {
    return this.detail(this.project(id));
  }

  private applyProjectInput(project: Project, input: Partial<ProjectInput>): void {
    if (input.name !== undefined) project.name = required(input.name, 'name', 'Project name');
    if (input.key !== undefined) {
      const key = input.key.trim().toUpperCase();
      if (!/^[A-Z][A-Z0-9]{1,7}$/.test(key)) {
        fail('invalid_input', 'Key must be 2 to 8 letters or digits, starting with a letter.', 'key');
      }
      if (this.data().projects.some((p) => p.id !== project.id && p.key === key)) {
        fail('conflict', `Another project already uses the key ${key}.`, 'key');
      }
      project.key = key;
    }
    if (input.description !== undefined) project.description = input.description.trim();
    if (input.businessPurpose !== undefined) project.businessPurpose = input.businessPurpose.trim();
    if (input.status !== undefined) project.status = oneOf(input.status, PROJECT_STATUSES, 'planning', 'status');
    if (input.priority !== undefined) project.priority = oneOf(input.priority, PRIORITIES, 'medium', 'priority');
    if (input.startDate !== undefined) project.startDate = checkDate(input.startDate, 'startDate', 'Start date');
    if (input.targetDate !== undefined) project.targetDate = checkDate(input.targetDate, 'targetDate', 'Target date');
    if (input.progressMethod !== undefined) project.progressMethod = oneOf(input.progressMethod, PROGRESS_METHODS, 'manual', 'progressMethod');
    if (input.manualProgressPct !== undefined) {
      const pct = input.manualProgressPct;
      if (pct !== null && (!Number.isInteger(pct) || pct < 0 || pct > 100)) {
        fail('invalid_input', 'Progress must be a whole number from 0 to 100.', 'manualProgressPct');
      }
      project.manualProgressPct = pct;
    }
    if (input.color !== undefined) project.color = oneOf(input.color, PROJECT_COLORS, 'blue', 'color');
  }

  async createProject(input: ProjectInput): Promise<ProjectDetail> {
    const now = this.now();
    const project: Project = {
      id: this.newId(), key: '', name: '', description: '', businessPurpose: '', status: 'planning', priority: 'medium',
      startDate: null, targetDate: null, progressMethod: 'manual', manualProgressPct: null, color: 'blue', version: 1, createdAt: now, updatedAt: now,
    };
    this.applyProjectInput(project, { ...input, name: input.name ?? '', key: input.key ?? '' });
    this.data().projects.push(project);
    this.data().taskCounters[project.id] = 1;
    this.log({ eventType: 'project.created', projectId: project.id, entityKind: 'project', entityId: project.id, description: `Created project ${project.name}` });
    this.commit();
    return this.detail(project);
  }

  async updateProject(id: Id, patch: Partial<ProjectInput>, expectedVersion?: number): Promise<ProjectDetail> {
    const project = this.project(id);
    if (expectedVersion !== undefined && expectedVersion !== project.version) {
      fail('conflict', 'This project was changed elsewhere. Reload it and try again.');
    }
    const before = { ...project };
    const draft = { ...project };
    this.applyProjectInput(draft, patch);
    Object.assign(project, draft, { version: project.version + 1, updatedAt: this.now() });
    if (before.status !== project.status) {
      this.log({ eventType: 'project.status_changed', projectId: id, entityKind: 'project', entityId: id, description: `${project.name}: status changed from ${before.status.replace('_', ' ')} to ${project.status.replace('_', ' ')}` });
    } else {
      this.log({ eventType: 'project.updated', projectId: id, entityKind: 'project', entityId: id, description: `Updated project ${project.name}` });
    }
    this.commit();
    return this.detail(project);
  }

  async deleteProject(id: Id, confirmName: string): Promise<void> {
    const project = this.project(id);
    if (confirmName !== project.name) fail('invalid_input', 'Type the project name exactly to confirm deletion.', 'confirmName');
    const data = this.data();
    const taskIds = new Set(data.tasks.filter((t) => t.projectId === id).map((t) => t.id));
    const recordIds = new Set(data.contextRecords.filter((r) => r.projectId === id).map((r) => r.id));
    data.projects = data.projects.filter((p) => p.id !== id);
    delete data.taskCounters[id];
    data.repositories = data.repositories.filter((r) => r.projectId !== id);
    data.milestones = data.milestones.filter((m) => m.projectId !== id);
    data.tasks = data.tasks.filter((t) => t.projectId !== id);
    data.checklist = data.checklist.filter((c) => !taskIds.has(c.taskId));
    data.comments = data.comments.filter((c) => !taskIds.has(c.taskId));
    data.links = data.links.filter((l) => !taskIds.has(l.taskId));
    data.dependencies = data.dependencies.filter((d) => !taskIds.has(d.taskId) && !taskIds.has(d.dependsOnTaskId));
    data.communicationTasks = data.communicationTasks.filter((c) => !taskIds.has(c.taskId));
    data.contextRecords = data.contextRecords.filter((r) => !recordIds.has(r.id));
    data.contextDocuments = data.contextDocuments.filter((d) => d.projectId !== id);
    data.proposals = data.proposals.filter((p) => p.projectId !== id);
    data.sessions = data.sessions.filter((s) => s.projectId !== id);
    data.activity = data.activity.filter((e) => e.projectId !== id);
    data.notifications = data.notifications.filter((n) => n.projectId !== id);
    data.valueEntries = data.valueEntries.filter((v) => v.projectId !== id);
    for (const comm of data.communications) if (comm.projectId === id) comm.projectId = null;
    for (const cred of data.credentials) if (cred.projectIds) cred.projectIds = cred.projectIds.filter((p) => p !== id);
    this.log({ eventType: 'project.deleted', projectId: null, entityKind: 'project', entityId: id, description: `Deleted project ${project.name} and everything in it` });
    this.commit();
  }

  async addRepository(projectId: Id, input: { name: string; role?: string; localPath?: string | null; remoteUrl?: string | null }): Promise<Repository> {
    const project = this.project(projectId);
    const localPath = input.localPath?.trim() || null;
    const remoteUrl = input.remoteUrl?.trim() || null;
    if (!localPath && !remoteUrl) fail('invalid_input', 'Give a local folder or a remote URL.', 'localPath');
    if (remoteUrl && !/^(https?:\/\/|git@|ssh:\/\/)/.test(remoteUrl)) fail('invalid_input', 'Remote must be an https, ssh or git@ URL.', 'remoteUrl');
    if (localPath && this.data().repositories.some((r) => r.projectId === projectId && r.localPath === localPath)) {
      fail('conflict', 'That folder is already associated with this project.', 'localPath');
    }
    const repository: Repository = {
      id: this.newId(), projectId, name: required(input.name, 'name', 'Repository name'), role: input.role?.trim() ?? '',
      localPath, remoteUrl, defaultBranch: null, createdAt: this.now(),
    };
    this.data().repositories.push(repository);
    this.log({ eventType: 'repository.added', projectId, entityKind: 'repository', entityId: repository.id, description: `Added repository ${repository.name} to ${project.name}` });
    this.commit();
    return { ...repository };
  }

  async removeRepository(id: Id): Promise<void> {
    const data = this.data();
    const repository = data.repositories.find((r) => r.id === id) ?? fail('not_found', 'Repository not found.');
    data.repositories = data.repositories.filter((r) => r.id !== id);
    data.contextDocuments = data.contextDocuments.filter((d) => d.repositoryId !== id);
    for (const task of data.tasks) if (task.repositoryId === id) task.repositoryId = null;
    this.log({ eventType: 'repository.removed', projectId: repository.projectId, entityKind: 'repository', entityId: id, description: `Removed repository ${repository.name}. Files on disk were not touched.` });
    this.commit();
  }

  async repositoryStatus(id: Id): Promise<RepositoryStatus> {
    const repository = this.data().repositories.find((r) => r.id === id) ?? fail('not_found', 'Repository not found.');
    const checkedAt = this.now();
    if (!repository.localPath) {
      return { repositoryId: id, ...folderStatus({ state: 'no_folder', checkedAt, message: 'This link has no folder on this computer, so there is nothing for Git to read.' }) };
    }
    if (!this.git) {
      return { repositoryId: id, ...folderStatus({ state: 'unavailable', checkedAt, message: 'This build cannot run Git. Start the preview with npm run dev, or use the desktop app.' }) };
    }
    return { repositoryId: id, ...(await this.git.read(repository.localPath)) };
  }

  async repositoryDiff(id: Id, request: DiffRequest = { source: 'upstream' }): Promise<RepositoryDiff> {
    const repository = this.data().repositories.find((r) => r.id === id) ?? fail('not_found', 'Repository not found.');
    const source = oneOf(request.source, DIFF_SOURCES, 'upstream', 'source');
    if (source === 'commit' && !/^[0-9a-f]{7,64}$/.test((request.commit ?? '').trim().toLowerCase())) {
      fail('invalid_input', 'Unknown comparison, or a commit hash is missing.');
    }
    const checkedAt = this.now();
    if (!repository.localPath) {
      return { repositoryId: id, ...folderDiff({ source, state: 'no_folder', checkedAt, message: 'This link has no folder on this computer, so there is nothing to compare.' }) };
    }
    if (!this.diffs) {
      return { repositoryId: id, ...folderDiff({ source, state: 'unavailable', checkedAt, message: 'This build cannot run Git. Start the preview with npm run dev, or use the desktop app.' }) };
    }
    const commit = request.commit?.trim().toLowerCase();
    return { repositoryId: id, ...(await this.diffs.diff(this.registry.activeId, id, { source, commit, ignoreWhitespace: request.ignoreWhitespace === true })) };
  }

  private milestone(id: Id): Milestone {
    return this.data().milestones.find((m) => m.id === id) ?? fail('not_found', 'Milestone not found.');
  }

  private applyMilestoneInput(milestone: Milestone, input: { title?: string; description?: string; targetDate?: IsoDate | null; weight?: number }): void {
    if (input.title !== undefined) milestone.title = required(input.title, 'title', 'Milestone title');
    if (input.description !== undefined) milestone.description = input.description.trim();
    if (input.targetDate !== undefined) milestone.targetDate = checkDate(input.targetDate, 'targetDate', 'Target date');
    if (input.weight !== undefined) {
      if (!Number.isInteger(input.weight) || input.weight < 1) fail('invalid_input', 'Weight must be a whole number of 1 or more.', 'weight');
      milestone.weight = input.weight;
    }
  }

  async addMilestone(projectId: Id, input: { title: string; description?: string; targetDate?: IsoDate | null; weight?: number }): Promise<Milestone> {
    this.project(projectId);
    const milestone: Milestone = { id: this.newId(), projectId, title: '', description: '', targetDate: null, weight: 1, completedAt: null, createdAt: this.now() };
    this.applyMilestoneInput(milestone, { ...input, title: input.title ?? '' });
    this.data().milestones.push(milestone);
    this.log({ eventType: 'milestone.created', projectId, entityKind: 'milestone', entityId: milestone.id, description: `Added milestone "${milestone.title}"` });
    this.commit();
    return { ...milestone };
  }

  async updateMilestone(id: Id, patch: { title?: string; description?: string; targetDate?: IsoDate | null; weight?: number }): Promise<Milestone> {
    const milestone = this.milestone(id);
    const draft = { ...milestone };
    this.applyMilestoneInput(draft, patch);
    Object.assign(milestone, draft);
    this.commit();
    return { ...milestone };
  }

  async setMilestoneCompleted(id: Id, completed: boolean): Promise<Milestone> {
    const milestone = this.milestone(id);
    if ((milestone.completedAt !== null) !== completed) {
      milestone.completedAt = completed ? this.now() : null;
      this.log({
        eventType: completed ? 'milestone.completed' : 'milestone.reopened', projectId: milestone.projectId, entityKind: 'milestone', entityId: id,
        description: completed ? `Milestone complete: ${milestone.title}` : `Reopened milestone: ${milestone.title}`,
      });
      this.commit();
    }
    return { ...milestone };
  }

  async removeMilestone(id: Id): Promise<void> {
    const milestone = this.milestone(id);
    const data = this.data();
    data.milestones = data.milestones.filter((m) => m.id !== id);
    for (const task of data.tasks) if (task.milestoneId === id) task.milestoneId = null;
    this.log({ eventType: 'milestone.removed', projectId: milestone.projectId, entityKind: 'milestone', entityId: id, description: `Removed milestone "${milestone.title}"` });
    this.commit();
  }

  // ---- Tasks --------------------------------------------------------------

  async listTasks(filter: import('../../domain/types').TaskFilter = {}): Promise<Task[]> {
    const data = this.data();
    const archived = new Set(data.projects.filter((p) => p.status === 'archived').map((p) => p.id));
    return data.tasks
      .filter((t) => {
        if (filter.projectId ? t.projectId !== filter.projectId : !filter.includeArchivedProjects && archived.has(t.projectId)) return false;
        if (filter.status && t.status !== filter.status) return false;
        if (filter.priority && t.priority !== filter.priority) return false;
        if (filter.repositoryId && t.repositoryId !== filter.repositoryId) return false;
        if (filter.blockedOnly && !t.isBlocked) return false;
        if (filter.assignee === 'unassigned' && t.assignee !== null) return false;
        if (filter.assignee === 'human' && t.assignee?.kind !== 'human') return false;
        if (filter.assignee && filter.assignee !== 'human' && filter.assignee !== 'unassigned') {
          if (t.assignee?.kind !== 'agent' || t.assignee.sessionId !== filter.assignee) return false;
        }
        return true;
      })
      .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.createdAt - b.createdAt))
      .map((t) => this.toTask(t));
  }

  async getTask(id: Id): Promise<TaskDetail> {
    const data = this.data();
    const task = this.toTask(this.storedTask(id));
    return {
      ...task,
      checklist: data.checklist.filter((c) => c.taskId === id).map((c) => ({ ...c })),
      comments: data.comments.filter((c) => c.taskId === id).sort((a, b) => a.createdAt - b.createdAt).map((c) => ({ ...c, anchor: c.anchor ? { ...c.anchor } : null })),
      links: data.links.filter((l) => l.taskId === id).map((l) => ({ ...l })),
      dependsOn: data.dependencies
        .filter((d) => d.taskId === id)
        .map((d) => this.toTask(this.storedTask(d.dependsOnTaskId)))
        .map(({ id: depId, displayId, title, status }) => ({ id: depId, displayId, title, status })),
    };
  }

  private lastRank(status: TaskStatus, exceptId?: Id): string | null {
    const ranks = this.data().tasks.filter((t) => t.status === status && t.id !== exceptId).map((t) => t.rank).sort();
    return ranks.at(-1) ?? null;
  }

  private checkTaskRefs(projectId: Id, repositoryId: Id | null | undefined, milestoneId: Id | null | undefined): void {
    const data = this.data();
    if (repositoryId && !data.repositories.some((r) => r.id === repositoryId && r.projectId === projectId)) {
      fail('invalid_input', 'That repository does not belong to this project.', 'repositoryId');
    }
    if (milestoneId && !data.milestones.some((m) => m.id === milestoneId && m.projectId === projectId)) {
      fail('invalid_input', 'That milestone does not belong to this project.', 'milestoneId');
    }
  }

  private insertTask(input: TaskInput, createdBy: Task['createdBy']): StoredTask {
    const project = this.project(input.projectId);
    if (project.status === 'archived') fail('invalid_state', 'Restore the project before adding tasks to it.');
    const status = oneOf(input.status, ['backlog', 'todo', 'in_progress'] as const, 'backlog', 'status');
    this.checkTaskRefs(project.id, input.repositoryId, input.milestoneId);
    const data = this.data();
    const number = data.taskCounters[project.id] ?? 1;
    data.taskCounters[project.id] = number + 1;
    const now = this.now();
    const task: StoredTask = {
      id: this.newId(), projectId: project.id, number, repositoryId: input.repositoryId ?? null, milestoneId: input.milestoneId ?? null,
      title: required(input.title, 'title', 'Title'), description: input.description?.trim() ?? '', acceptanceCriteria: input.acceptanceCriteria?.trim() ?? '',
      status, priority: oneOf(input.priority, PRIORITIES, 'medium', 'priority'), dueDate: checkDate(input.dueDate, 'dueDate', 'Due date'),
      rank: rankBetween(this.lastRank(status), null), assignee: null, isBlocked: false, blockedReason: null,
      reviewState: null, reviewSummary: null, reviewNote: null, completedAt: null, createdBy, version: 1, createdAt: now, updatedAt: now,
    };
    data.tasks.push(task);
    return task;
  }

  async createTask(input: TaskInput): Promise<Task> {
    const stored = this.insertTask(input, 'human');
    const task = this.toTask(stored);
    this.log({ eventType: 'task.created', projectId: task.projectId, entityKind: 'task', entityId: task.id, description: `Created ${task.displayId}: ${task.title}` });
    this.commit();
    return task;
  }

  private touch(task: StoredTask): void {
    task.version += 1;
    task.updatedAt = this.now();
  }

  async updateTask(id: Id, patch: import('../client').TaskPatch, expectedVersion?: number): Promise<Task> {
    const task = this.storedTask(id);
    if (expectedVersion !== undefined && expectedVersion !== task.version) {
      fail('conflict', 'This task was changed elsewhere. Reload it and try again.');
    }
    const draft = { ...task };
    if (patch.title !== undefined) draft.title = required(patch.title, 'title', 'Title');
    if (patch.description !== undefined) draft.description = patch.description.trim();
    if (patch.acceptanceCriteria !== undefined) draft.acceptanceCriteria = patch.acceptanceCriteria.trim();
    if (patch.priority !== undefined) draft.priority = oneOf(patch.priority, PRIORITIES, 'medium', 'priority');
    if (patch.dueDate !== undefined) draft.dueDate = checkDate(patch.dueDate, 'dueDate', 'Due date');
    if (patch.repositoryId !== undefined) draft.repositoryId = patch.repositoryId;
    if (patch.milestoneId !== undefined) draft.milestoneId = patch.milestoneId;
    this.checkTaskRefs(task.projectId, draft.repositoryId, draft.milestoneId);
    Object.assign(task, draft);
    this.touch(task);
    this.log({ eventType: 'task.updated', projectId: task.projectId, entityKind: 'task', entityId: id, description: `Edited ${this.toTask(task).displayId}` });
    this.commit();
    return this.toTask(task);
  }

  /** Applies the side effects of entering or leaving a status. The human may move a task anywhere. */
  private setStatus(task: StoredTask, to: TaskStatus): void {
    const from = task.status;
    if (from === to) return;
    task.status = to;
    if (to === 'done') {
      task.completedAt = this.now();
      if (from === 'in_review') task.reviewState = 'approved';
    } else {
      task.completedAt = null;
    }
    if (to === 'in_review') {
      task.reviewState = 'pending';
      task.reviewNote = null;
      this.data().reviewSubmittedAt[task.id] = this.now();
    } else if (from === 'in_review' && to !== 'done') {
      task.reviewState = null;
    }
  }

  async moveTask(id: Id, placement: import('../client').TaskPlacement): Promise<Task> {
    const task = this.storedTask(id);
    const to = oneOf(placement.status, TASK_STATUSES, task.status, 'status');
    const neighbour = (neighbourId: Id | null | undefined): StoredTask | null => {
      if (!neighbourId || neighbourId === id) return null;
      const other = this.data().tasks.find((t) => t.id === neighbourId);
      return other && other.status === to ? other : null;
    };
    const above = neighbour(placement.aboveTaskId);
    const below = neighbour(placement.belowTaskId);
    let rank: string;
    if (above) {
      // Directly below `above`, before whatever follows it now. When the view is current
      // that is `below`; when it is out of date this still puts the task where it was dropped.
      const next = this.data().tasks.filter((t) => t.status === to && t.id !== id && t.rank > above.rank).map((t) => t.rank).sort()[0] ?? null;
      rank = rankBetween(above.rank, next);
    } else if (below) {
      const previous = this.data().tasks.filter((t) => t.status === to && t.id !== id && t.rank < below.rank).map((t) => t.rank).sort().at(-1) ?? null;
      rank = rankBetween(previous, below.rank);
    } else rank = rankBetween(this.lastRank(to, id), null);

    const from = task.status;
    this.setStatus(task, to);
    task.rank = rank;
    this.touch(task);
    if (from !== to) {
      const view = this.toTask(task);
      this.log({
        eventType: to === 'done' ? 'task.completed' : 'task.status_changed', projectId: task.projectId, entityKind: 'task', entityId: id,
        description: `${view.displayId} moved from ${STATUS_LABEL[from]} to ${STATUS_LABEL[to]}`,
      });
    }
    this.commit();
    return this.toTask(task);
  }

  async setTaskBlocked(id: Id, reason: string | null): Promise<Task> {
    const task = this.storedTask(id);
    const view = this.toTask(task);
    if (reason === null) {
      if (task.isBlocked) {
        task.isBlocked = false;
        task.blockedReason = null;
        this.touch(task);
        this.log({ eventType: 'task.unblocked', projectId: task.projectId, entityKind: 'task', entityId: id, description: `${view.displayId} is no longer blocked` });
      }
    } else {
      task.isBlocked = true;
      task.blockedReason = required(reason, 'reason', 'A reason');
      this.touch(task);
      this.log({ eventType: 'task.blocked', projectId: task.projectId, entityKind: 'task', entityId: id, description: `${view.displayId} blocked: ${task.blockedReason}` });
    }
    this.commit();
    return this.toTask(task);
  }

  async assignTaskToMe(id: Id): Promise<Task> {
    const task = this.storedTask(id);
    const before = this.toTask(task);
    task.assignee = { kind: 'human' };
    this.touch(task);
    const took = before.assignee?.kind === 'agent' ? ` (taken over from ${before.assignee.agentName})` : '';
    this.log({ eventType: 'task.assigned', projectId: task.projectId, entityKind: 'task', entityId: id, description: `${before.displayId} assigned to you${took}` });
    this.commit();
    return this.toTask(task);
  }

  async releaseTask(id: Id): Promise<Task> {
    const task = this.storedTask(id);
    if (task.assignee === null) fail('invalid_state', 'This task is not assigned.');
    const before = this.toTask(task);
    task.assignee = null;
    for (const session of this.data().sessions) if (session.taskId === id) session.taskId = null;
    this.touch(task);
    const from = before.assignee?.kind === 'agent' ? before.assignee.agentName : 'you';
    this.log({ eventType: 'task.released', projectId: task.projectId, entityKind: 'task', entityId: id, description: `${before.displayId} released from ${from}` });
    this.commit();
    return this.toTask(task);
  }

  async decideReview(id: Id, decision: 'approve' | 'request_changes', note?: string): Promise<Task> {
    const task = this.storedTask(id);
    if (task.status !== 'in_review') fail('invalid_state', `This task is ${STATUS_LABEL[task.status]}, not In Review.`);
    const view = this.toTask(task);
    const trimmed = note?.trim() ?? '';
    if (decision === 'approve') {
      this.setStatus(task, 'done');
      task.reviewNote = trimmed || null;
      task.rank = rankBetween(this.lastRank('done', id), null);
      this.log({ eventType: 'task.approved', projectId: task.projectId, entityKind: 'task', entityId: id, description: `You approved ${view.displayId}` });
    } else {
      // Comments on the changed lines since the task was submitted count as the reason.
      const since = this.data().reviewSubmittedAt[id] ?? 0;
      const lineComments = this.data().comments.filter((c) => c.taskId === id && c.anchor && c.authorKind === 'human' && c.createdAt >= since).length;
      if (!trimmed && lineComments === 0) fail('invalid_input', 'Say what needs to change, here or on the lines that need it.', 'note');
      this.setStatus(task, 'in_progress');
      task.reviewState = 'changes_requested';
      task.reviewNote = trimmed || null;
      task.rank = rankBetween(this.lastRank('in_progress', id), null);
      this.log({ eventType: 'task.changes_requested', projectId: task.projectId, entityKind: 'task', entityId: id, description: `You requested changes on ${view.displayId}` });
    }
    if (trimmed) {
      this.data().comments.push({ id: this.newId(), taskId: id, kind: 'review', authorKind: 'human', authorLabel: 'You', body: trimmed, createdAt: this.now(), anchor: null });
    }
    this.touch(task);
    this.commit();
    return this.toTask(task);
  }

  async deleteTask(id: Id): Promise<void> {
    const task = this.storedTask(id);
    const view = this.toTask(task);
    const data = this.data();
    data.tasks = data.tasks.filter((t) => t.id !== id);
    data.checklist = data.checklist.filter((c) => c.taskId !== id);
    data.comments = data.comments.filter((c) => c.taskId !== id);
    data.links = data.links.filter((l) => l.taskId !== id);
    data.dependencies = data.dependencies.filter((d) => d.taskId !== id && d.dependsOnTaskId !== id);
    data.communicationTasks = data.communicationTasks.filter((c) => c.taskId !== id);
    for (const session of data.sessions) if (session.taskId === id) session.taskId = null;
    this.log({ eventType: 'task.deleted', projectId: task.projectId, entityKind: 'task', entityId: id, description: `Deleted ${view.displayId}: ${view.title}` });
    this.commit();
  }

  async addChecklistItem(taskId: Id, text: string): Promise<ChecklistItem> {
    this.storedTask(taskId);
    const item: ChecklistItem = { id: this.newId(), taskId, text: required(text, 'text', 'Checklist text'), isDone: false };
    this.data().checklist.push(item);
    this.commit();
    return { ...item };
  }

  async setChecklistItemDone(id: Id, done: boolean): Promise<ChecklistItem> {
    const item = this.data().checklist.find((c) => c.id === id) ?? fail('not_found', 'Checklist item not found.');
    item.isDone = done;
    this.commit();
    return { ...item };
  }

  async removeChecklistItem(id: Id): Promise<void> {
    const data = this.data();
    data.checklist = data.checklist.filter((c) => c.id !== id);
    this.commit();
  }

  async addComment(taskId: Id, body: string): Promise<void> {
    this.storedTask(taskId);
    this.data().comments.push({
      id: this.newId(), taskId, kind: 'comment', authorKind: 'human', authorLabel: 'You', body: required(body, 'body', 'Comment'), createdAt: this.now(), anchor: null,
    });
    this.commit();
  }

  async addDependency(taskId: Id, dependsOnTaskId: Id): Promise<void> {
    const task = this.storedTask(taskId);
    const other = this.storedTask(dependsOnTaskId);
    if (taskId === dependsOnTaskId) fail('invalid_input', 'A task cannot depend on itself.');
    const data = this.data();
    if (data.dependencies.some((d) => d.taskId === taskId && d.dependsOnTaskId === dependsOnTaskId)) return;
    // Refuse a cycle: `other` must not already depend, directly or not, on `task`.
    const seen = new Set<Id>();
    const stack = [dependsOnTaskId];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (current === taskId) fail('invalid_input', `${this.toTask(other).displayId} already depends on ${this.toTask(task).displayId}.`);
      if (seen.has(current)) continue;
      seen.add(current);
      for (const d of data.dependencies) if (d.taskId === current) stack.push(d.dependsOnTaskId);
    }
    data.dependencies.push({ taskId, dependsOnTaskId });
    this.commit();
  }

  async removeDependency(taskId: Id, dependsOnTaskId: Id): Promise<void> {
    const data = this.data();
    data.dependencies = data.dependencies.filter((d) => !(d.taskId === taskId && d.dependsOnTaskId === dependsOnTaskId));
    this.commit();
  }

  private addLink(taskId: Id, link: Pick<TaskLink, 'kind' | 'commitSha' | 'url' | 'title'>, addedBy: TaskLink['addedBy'] = 'human'): void {
    this.storedTask(taskId);
    const data = this.data();
    if (data.links.some((l) => l.taskId === taskId && l.kind === link.kind && l.commitSha === link.commitSha && l.url === link.url)) {
      fail('conflict', 'That link is already on this task.');
    }
    data.links.push({ id: this.newId(), taskId, addedBy, createdAt: this.now(), ...link });
  }

  async linkCommit(taskId: Id, sha: string, title = ''): Promise<void> {
    const normalized = sha.trim().toLowerCase();
    if (!/^[0-9a-f]{7,64}$/.test(normalized)) fail('invalid_input', 'A commit is 7 to 64 hexadecimal characters.', 'sha');
    this.addLink(taskId, { kind: 'commit', commitSha: normalized, url: null, title: title.trim() });
    this.commit();
  }

  async linkPullRequest(taskId: Id, url: string, title = ''): Promise<void> {
    const trimmed = url.trim();
    let parsed: URL | null = null;
    try {
      parsed = new URL(trimmed);
    } catch {
      parsed = null;
    }
    if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) fail('invalid_input', 'Enter the full web address of the pull request.', 'url');
    this.addLink(taskId, { kind: 'pull_request', commitSha: null, url: trimmed, title: title.trim() });
    this.commit();
  }

  async removeLink(id: Id): Promise<void> {
    const data = this.data();
    data.links = data.links.filter((l) => l.id !== id);
    this.commit();
  }

  // ---- Reviewing a task's changes ------------------------------------------

  async taskChanges(taskId: Id, options: { ignoreWhitespace?: boolean } = {}): Promise<TaskChanges> {
    const data = this.data();
    const task = this.storedTask(taskId);
    const links = data.links.filter((l) => l.taskId === taskId && l.kind === 'commit').sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    const linked = data.repositories.filter((r) => r.projectId === task.projectId && r.localPath);
    const repositories = [...linked.filter((r) => r.id === task.repositoryId), ...linked.filter((r) => r.id !== task.repositoryId)];
    const focus = data.reviewFocus.filter((f) => f.taskId === taskId).map(({ path, note }) => ({ path, note }));

    // The scopes declared by the sessions that worked on the task.
    const holder = task.assignee?.kind === 'agent' ? task.assignee.sessionId : null;
    const scopes: DeclaredScope[] = data.sessions
      .filter((s) => s.id === holder || s.taskId === taskId)
      .flatMap((s) => s.scopes.flatMap((pattern) => {
        try {
          return [{ sessionId: s.id, repositoryId: s.repositoryId, segments: normalizeScope(pattern) }];
        } catch {
          return [];
        }
      }));
    const declaredScope = [...new Set(scopes.map((s) => (s.segments.length === 0 ? '.' : s.segments.join('/'))))].sort();

    const commits: CommitChanges[] = [];
    const outsideAll = new Set<string>();
    for (const link of links) {
      const sha = link.commitSha!;
      const changes = await this.commitChanges(sha, repositories, options.ignoreWhitespace === true);
      const outside = scopes.length === 0 ? new Set<string>() : new Set(outsideScopes(changes.files.map((f) => f.path), scopes, changes.repositoryId));
      for (const file of changes.files) {
        file.viewed = data.viewedFiles.some((v) => v.taskId === taskId && v.commitSha === sha && v.path === file.path);
        file.focusNote = focus.find((f) => coversPath(f.path, file.path))?.note ?? null;
        file.outsideScope = outside.has(file.path);
      }
      outside.forEach((p) => outsideAll.add(p));
      commits.push(changes);
    }
    return { taskId, checkedAt: this.now(), commits, focus, declaredScope, outsideScope: [...outsideAll].sort() };
  }

  private async commitChanges(sha: string, repositories: Repository[], ignoreWhitespace: boolean): Promise<CommitChanges> {
    const unread = (state: CommitChanges['state'], message: string): CommitChanges => ({ sha, repositoryId: null, repositoryName: null, state, message, commit: null, files: [], omittedFiles: 0 });
    if (!this.diffs) return unread('unavailable', 'This build cannot run Git. Start the preview with npm run dev, or use the desktop app.');
    if (repositories.length === 0) return unread('no_folder', 'The project has no repository folder on this computer, so the commit cannot be read.');
    for (const repository of repositories) {
      const diff = await this.diffs.diff(this.registry.activeId, repository.id, { source: 'commit', commit: sha, ignoreWhitespace });
      if (diff.state === 'no_commit' || (diff.state === 'error' && /not linked|not a Git repository|does not exist/i.test(diff.message ?? ''))) continue;
      return {
        sha, repositoryId: repository.id, repositoryName: repository.name,
        state: diff.state === 'ok' || diff.state === 'too_large' || diff.state === 'git_missing' ? diff.state : 'error',
        message: diff.message, commit: diff.commit,
        files: diff.files.map((file) => ({ ...file, viewed: false, focusNote: null, outsideScope: false })),
        omittedFiles: diff.omittedFiles,
      };
    }
    return unread('not_found', 'No linked repository on this computer has this commit. It may not be fetched yet, or it may be in a folder the project does not link.');
  }

  async addLineComment(taskId: Id, anchor: CommentAnchor, body: string): Promise<void> {
    const task = this.storedTask(taskId);
    const data = this.data();
    const commitSha = (anchor.commitSha ?? '').trim().toLowerCase();
    if (!/^[0-9a-f]{7,64}$/.test(commitSha)) fail('invalid_input', 'A commit is 7 to 64 hexadecimal characters.', 'sha');
    const path = (anchor.path ?? '').trim();
    if (!path || path.length > 1024 || path.startsWith('/')) fail('invalid_input', 'Give the file’s path in the repository.', 'path');
    if (!Number.isInteger(anchor.lineStart) || anchor.lineStart < 1 || !Number.isInteger(anchor.lineEnd) || anchor.lineEnd < anchor.lineStart) {
      fail('invalid_input', 'Pick the lines the comment is about.', 'lines');
    }
    if (anchor.side !== 'old' && anchor.side !== 'new') fail('invalid_input', 'Pick the lines the comment is about.', 'lines');
    const text = required(body, 'body', 'Comment');
    if (!data.links.some((l) => l.taskId === taskId && l.kind === 'commit' && l.commitSha === commitSha)) fail('invalid_input', 'That commit is not linked to this task.', 'commitSha');
    if (anchor.repositoryId && !data.repositories.some((r) => r.id === anchor.repositoryId && r.projectId === task.projectId)) {
      fail('invalid_input', 'That repository does not belong to this project.', 'repositoryId');
    }
    const stored: CommentAnchor = { repositoryId: anchor.repositoryId ?? null, commitSha, path, side: anchor.side, lineStart: anchor.lineStart, lineEnd: anchor.lineEnd };
    data.comments.push({ id: this.newId(), taskId, kind: 'comment', authorKind: 'human', authorLabel: 'You', body: text, createdAt: this.now(), anchor: stored });
    const lines = stored.lineStart === stored.lineEnd ? `line ${stored.lineStart}` : `lines ${stored.lineStart}–${stored.lineEnd}`;
    this.log({ eventType: 'task.line_comment', projectId: task.projectId, entityKind: 'task', entityId: taskId, description: `Comment on ${path} ${lines} in ${this.toTask(task).displayId}` });
    this.commit();
  }

  async setFileViewed(taskId: Id, commitSha: string, path: string, viewed: boolean): Promise<void> {
    this.storedTask(taskId);
    const data = this.data();
    const sha = commitSha.trim().toLowerCase();
    if (!/^[0-9a-f]{7,64}$/.test(sha)) fail('invalid_input', 'A commit is 7 to 64 hexadecimal characters.', 'sha');
    const file = path.trim();
    if (!file || file.length > 1024 || file.startsWith('/')) fail('invalid_input', 'Give the file’s path in the repository.', 'path');
    if (!data.links.some((l) => l.taskId === taskId && l.kind === 'commit' && l.commitSha === sha)) fail('invalid_input', 'That commit is not linked to this task.', 'commitSha');
    data.viewedFiles = data.viewedFiles.filter((v) => !(v.taskId === taskId && v.commitSha === sha && v.path === file));
    if (viewed) data.viewedFiles.push({ taskId, commitSha: sha, path: file, viewedAt: this.now() });
    this.commit();
  }

  async pullRequestStatus(linkId: Id): Promise<PullRequestStatus> {
    const link = this.data().links.find((l) => l.id === linkId && l.kind === 'pull_request') ?? fail('not_found', 'Pull request link not found.');
    return {
      url: link.url ?? '', state: 'unavailable', message: 'The browser preview cannot run the GitHub CLI. Pull request status is shown in the desktop app.', checkedAt: this.now(),
      number: null, title: null, prState: null, isDraft: false, reviewDecision: null, checks: { passed: 0, failed: 0, pending: 0, skipped: 0 }, failingChecks: [],
    };
  }

  async githubSettings(): Promise<GithubSettings> {
    return { enabled: false, cliVersion: null };
  }

  async setGithubEnabled(_enabled: boolean): Promise<GithubSettings> {
    return fail('unavailable', 'Reading pull requests from GitHub needs the desktop app: the browser preview cannot run the GitHub CLI.');
  }

  // ---- Activity and Inbox -------------------------------------------------

  async listActivity(filter: import('../../domain/types').ActivityFilter = {}, cursor: string | null = null, limit = 50) {
    const events = this.data()
      .activity.filter((e) => {
        if (filter.projectId && e.projectId !== filter.projectId) return false;
        if (filter.source && e.source !== filter.source) return false;
        if (filter.eventTypePrefix && !e.eventType.startsWith(filter.eventTypePrefix)) return false;
        const day = localDate(e.occurredAt);
        if (filter.from && day < filter.from) return false;
        if (filter.to && day > filter.to) return false;
        return true;
      })
      .sort((a, b) => b.occurredAt - a.occurredAt || (a.id < b.id ? 1 : -1));
    const offset = cursor ? Number(cursor) : 0;
    if (!Number.isInteger(offset) || offset < 0) fail('invalid_input', 'Unknown page.', 'cursor');
    const size = Math.min(Math.max(limit, 1), 200);
    const items = events.slice(offset, offset + size).map((e) => ({ ...e }));
    return { items, nextCursor: offset + size < events.length ? String(offset + size) : null };
  }

  private stripNotification({ dedupeKey: _dedupeKey, ...rest }: StoredNotification): Notification {
    return rest;
  }

  async listNotifications(options: { includeClosed?: boolean } = {}): Promise<Notification[]> {
    this.commit();
    const severity = { urgent: 0, attention: 1, info: 2 };
    return this.data()
      .notifications.filter((n) => options.includeClosed || n.state === 'open')
      .sort((a, b) => Number(a.state !== 'open') - Number(b.state !== 'open') || severity[a.severity] - severity[b.severity] || b.createdAt - a.createdAt)
      .map((n) => this.stripNotification(n));
  }

  private notification(id: Id): StoredNotification {
    return this.data().notifications.find((n) => n.id === id) ?? fail('not_found', 'Notification not found.');
  }

  async markNotificationRead(id: Id, read: boolean): Promise<void> {
    this.notification(id).isRead = read;
    this.commit();
  }

  async closeNotification(id: Id, state: 'resolved' | 'dismissed'): Promise<void> {
    const notification = this.notification(id);
    notification.state = state;
    notification.isRead = true;
    this.commit();
  }

  // ---- Communications -----------------------------------------------------

  private communicationView(comm: StoredCommunication): Communication {
    return { ...comm, taskIds: this.data().communicationTasks.filter((c) => c.communicationId === comm.id).map((c) => c.taskId) };
  }

  async listCommunications(projectId?: Id): Promise<Communication[]> {
    return this.data()
      .communications.filter((c) => !projectId || c.projectId === projectId)
      .sort((a, b) => b.occurredAt - a.occurredAt)
      .map((c) => this.communicationView(c));
  }

  async createCommunication(input: import('../client').CommunicationInput): Promise<Communication> {
    if (input.projectId) this.project(input.projectId);
    const now = this.now();
    const comm: StoredCommunication = {
      id: this.newId(), projectId: input.projectId ?? null, channel: oneOf(input.channel, CHANNELS, 'other', 'channel'),
      counterpart: input.counterpart?.trim() ?? '', subject: required(input.subject, 'subject', 'Subject'), body: input.body?.trim() ?? '',
      occurredAt: input.occurredAt ?? now, isRequest: input.isRequest ?? false, status: 'open', createdAt: now,
    };
    this.data().communications.push(comm);
    this.log({ eventType: 'communication.recorded', projectId: comm.projectId, entityKind: 'communication', entityId: comm.id, description: `Recorded ${comm.isRequest ? 'request' : 'communication'}: ${comm.subject}` });
    this.commit();
    return this.communicationView(comm);
  }

  private communication(id: Id): StoredCommunication {
    return this.data().communications.find((c) => c.id === id) ?? fail('not_found', 'Communication not found.');
  }

  async archiveCommunication(id: Id): Promise<void> {
    this.communication(id).status = 'archived';
    this.commit();
  }

  async convertCommunicationToTask(id: Id, input: TaskInput): Promise<Task> {
    const comm = this.communication(id);
    const stored = this.insertTask(input, 'human');
    this.data().communicationTasks.push({ communicationId: id, taskId: stored.id });
    comm.status = 'converted';
    if (comm.projectId === null) comm.projectId = input.projectId;
    const task = this.toTask(stored);
    this.log({ eventType: 'task.created', projectId: task.projectId, entityKind: 'task', entityId: task.id, description: `Created ${task.displayId} from "${comm.subject}"` });
    this.commit();
    return task;
  }

  // ---- Business value -----------------------------------------------------

  private checkValueEntry(entry: ValueEntry): void {
    required(entry.label, 'label', 'Label');
    if (!(VALUE_CATEGORIES as readonly string[]).includes(entry.category)) fail('invalid_input', 'Unknown category.', 'category');
    if (!/^[A-Z]{3}$/.test(entry.currency)) fail('invalid_input', 'Currency is a three-letter code such as USD.', 'currency');
    const whole = (n: number | null) => n === null || (Number.isInteger(n) && n >= 0);
    if (!whole(entry.amountMinor)) fail('invalid_input', 'Amount must be zero or more.', 'amountMinor');
    if (!whole(entry.hoursHundredths)) fail('invalid_input', 'Hours must be zero or more.', 'hoursHundredths');
    if (entry.category === 'hours_saved') {
      if (entry.hoursHundredths === null) fail('invalid_input', 'Enter the hours saved.', 'hoursHundredths');
    } else {
      if (entry.hoursHundredths !== null) fail('invalid_input', 'Hours apply only to "hours saved" entries.', 'hoursHundredths');
      if (entry.category !== 'operational_improvement' && entry.amountMinor === null) fail('invalid_input', 'Enter an amount.', 'amountMinor');
    }
    if (!Number.isInteger(entry.escalationBps) || entry.escalationBps < -10_000 || entry.escalationBps > 100_000) {
      fail('invalid_input', 'Escalation must be between -100% and 1000% a year.', 'escalationBps');
    }
    if (entry.periodStart && entry.periodEnd && entry.periodStart > entry.periodEnd) fail('invalid_input', 'The period ends before it starts.', 'periodEnd');
    // A verified figure must say what verifies it.
    if (entry.certainty === 'verified' && entry.evidence.trim().length === 0) {
      fail('invalid_input', 'A verified figure needs evidence: say what confirms it.', 'evidence');
    }
  }

  private buildValueEntry(base: ValueEntry, input: Partial<ValueEntryInput>): ValueEntry {
    const entry: ValueEntry = {
      ...base,
      category: input.category ?? base.category,
      certainty: input.certainty ?? base.certainty,
      label: (input.label ?? base.label).trim(),
      amountMinor: input.amountMinor !== undefined ? input.amountMinor : base.amountMinor,
      currency: (input.currency ?? base.currency).trim().toUpperCase(),
      hoursHundredths: input.hoursHundredths !== undefined ? input.hoursHundredths : base.hoursHundredths,
      cadence: input.cadence ?? base.cadence,
      escalationBps: input.escalationBps ?? base.escalationBps,
      periodStart: input.periodStart !== undefined ? checkDate(input.periodStart, 'periodStart', 'Period start') : base.periodStart,
      periodEnd: input.periodEnd !== undefined ? checkDate(input.periodEnd, 'periodEnd', 'Period end') : base.periodEnd,
      assumptions: (input.assumptions ?? base.assumptions).trim(),
      source: (input.source ?? base.source).trim(),
      evidence: (input.evidence ?? base.evidence).trim(),
      updatedAt: this.now(),
    };
    this.checkValueEntry(entry);
    return entry;
  }

  async listValueEntries(projectId: Id): Promise<ValueEntry[]> {
    this.project(projectId);
    return this.data().valueEntries.filter((v) => v.projectId === projectId).sort((a, b) => a.createdAt - b.createdAt).map((v) => ({ ...v }));
  }

  async createValueEntry(input: ValueEntryInput): Promise<ValueEntry> {
    const project = this.project(input.projectId);
    const now = this.now();
    const blank: ValueEntry = {
      id: this.newId(), projectId: project.id, category: 'savings', certainty: 'projected', label: '', amountMinor: null, currency: 'USD',
      hoursHundredths: null, cadence: 'one_time', escalationBps: 0, periodStart: null, periodEnd: null, assumptions: '', source: '', evidence: '',
      createdAt: now, updatedAt: now,
    };
    const entry = this.buildValueEntry(blank, input);
    this.data().valueEntries.push(entry);
    this.log({ eventType: 'value.recorded', projectId: project.id, entityKind: 'value_entry', entityId: entry.id, description: `Recorded ${entry.certainty} value entry: ${entry.label}` });
    this.commit();
    return { ...entry };
  }

  async updateValueEntry(id: Id, patch: Partial<ValueEntryInput>): Promise<ValueEntry> {
    const data = this.data();
    const index = data.valueEntries.findIndex((v) => v.id === id);
    const existing = data.valueEntries[index] ?? fail('not_found', 'Value entry not found.');
    const entry = this.buildValueEntry(existing, patch);
    data.valueEntries[index] = entry;
    if (existing.certainty !== entry.certainty) {
      this.log({ eventType: 'value.certainty_changed', projectId: entry.projectId, entityKind: 'value_entry', entityId: id, description: `"${entry.label}" marked ${entry.certainty}` });
    }
    this.commit();
    return { ...entry };
  }

  async deleteValueEntry(id: Id): Promise<void> {
    const data = this.data();
    data.valueEntries = data.valueEntries.filter((v) => v.id !== id);
    this.commit();
  }

  async getValueSummary(options: { projectId?: Id; start: IsoDate; end: IsoDate }): Promise<ValueSummary> {
    if (!isValidDate(options.start) || !isValidDate(options.end)) fail('invalid_input', 'The period needs valid dates.');
    const archived = new Set(this.data().projects.filter((p) => p.status === 'archived').map((p) => p.id));
    const entries = this.data().valueEntries.filter((v) => (options.projectId ? v.projectId === options.projectId : !archived.has(v.projectId)));
    const horizon = { start: options.start, end: options.end };
    return { horizon, ...summarizeValue(entries, horizon), entryCount: entries.length };
  }

  // ---- Progress reports (service/report.rs) ------------------------------

  async progressReport(request: ReportRequest): Promise<ProgressReport> {
    const now = this.now();
    const period = checkPeriod(request.start, request.end, request.from, request.to, now);
    if ('field' in period) fail('invalid_input', period.reason, period.field);
    const { start, end, from, to } = period as Exclude<typeof period, { field: string }>;
    const data = this.data();
    if (request.projectId !== null) this.project(request.projectId);

    interface Found {
      tasks: Map<Id, number>;
      milestones: Map<Id, number>;
      other: Map<OtherWorkKind, number>;
    }
    const found = new Map<Id, Found>();
    const into = (projectId: Id): Found => {
      let entry = found.get(projectId);
      if (!entry) found.set(projectId, (entry = { tasks: new Map(), milestones: new Map(), other: new Map() }));
      return entry;
    };
    if (request.projectId !== null) into(request.projectId);
    const events = data.activity
      .filter((e) => e.source === 'human' && e.occurredAt >= from && e.occurredAt <= to && e.projectId !== null)
      .filter((e) => request.projectId === null || e.projectId === request.projectId)
      .sort((a, b) => a.occurredAt - b.occurredAt || a.id.localeCompare(b.id));
    for (const event of events) {
      const counted = classifyEvent(event.eventType);
      if (!counted || event.entityId === null || event.projectId === null) continue;
      const work = into(event.projectId);
      if (counted.kind === 'task_completed') work.tasks.set(event.entityId, event.occurredAt);
      else if (counted.kind === 'milestone_completed') work.milestones.set(event.entityId, event.occurredAt);
      else if (this.stillThere(event.entityKind, event.entityId)) work.other.set(counted.work, (work.other.get(counted.work) ?? 0) + 1);
    }

    const byTime = <T extends { completedAt: number; id: Id }>(a: T, b: T) => a.completedAt - b.completedAt || a.id.localeCompare(b.id);
    const projects: ReportProject[] = [];
    for (const [projectId, work] of found) {
      const project = data.projects.find((p) => p.id === projectId);
      if (!project) continue;
      const milestones: ReportMilestone[] = [];
      for (const [id, at] of work.milestones) {
        const milestone = data.milestones.find((m) => m.id === id);
        if (milestone) milestones.push({ id, title: milestone.title, completedAt: at, reopened: milestone.completedAt === null });
      }
      milestones.sort(byTime);
      const byRepository = new Map<Id | null, ReportTask[]>();
      for (const [id, at] of work.tasks) {
        const stored = data.tasks.find((t) => t.id === id);
        if (!stored) continue;
        const task = this.toTask(stored);
        const links = data.links.filter((l) => l.taskId === id).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
        const repositoryId = task.repositoryId !== null && data.repositories.some((r) => r.id === task.repositoryId) ? task.repositoryId : null;
        const list = byRepository.get(repositoryId) ?? [];
        list.push({ id, displayId: task.displayId, title: task.title, priority: task.priority, completedAt: at, reopened: task.status !== 'done', links: links.map((l) => ({ ...l })) });
        byRepository.set(repositoryId, list);
      }
      const repositories: ReportRepository[] = data.repositories
        .filter((r) => r.projectId === projectId)
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
        .map((r) => ({ id: r.id, name: r.name, remoteUrl: r.remoteUrl, tasks: (byRepository.get(r.id) ?? []).sort(byTime) }));
      const unattached = byRepository.get(null);
      if (unattached && unattached.length > 0) repositories.push({ id: null, name: null, remoteUrl: null, tasks: unattached.sort(byTime) });
      const otherWork = OTHER_WORK_KINDS.filter((kind) => work.other.has(kind)).map((kind) => ({ kind, count: work.other.get(kind) ?? 0 }));
      const hasWork = milestones.length > 0 || repositories.some((r) => r.tasks.length > 0) || otherWork.length > 0;
      if (request.projectId === null && !hasWork) continue;
      projects.push({
        id: project.id, key: project.key, name: project.name, status: project.status,
        progress: this.summary(project).progress, milestones, repositories, otherWork,
      });
    }
    projects.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id));

    const allRepositories = projects.flatMap((p) => p.repositories);
    return {
      start, end, from, to, generatedAt: now, projects,
      tasksCompleted: allRepositories.reduce((n, r) => n + r.tasks.length, 0),
      milestonesCompleted: projects.reduce((n, p) => n + p.milestones.length, 0),
      repositoriesWithWork: allRepositories.filter((r) => r.id !== null && r.tasks.length > 0).length,
    };
  }

  /** Whether the thing an activity entry is about still exists; deleted things do not count. */
  private stillThere(kind: string | null, id: Id): boolean {
    const data = this.data();
    switch (kind) {
      case 'task': return data.tasks.some((t) => t.id === id);
      case 'communication': return data.communications.some((c) => c.id === id);
      case 'context_record': return data.contextRecords.some((r) => r.id === id);
      case 'context_document': return data.contextDocuments.some((d) => d.id === id);
      case 'proposal': return data.proposals.some((p) => p.id === id);
      default: return true;
    }
  }

  // ---- Context ------------------------------------------------------------

  async listContextRecords(projectId: Id): Promise<ContextRecord[]> {
    this.project(projectId);
    return this.data().contextRecords.filter((r) => r.projectId === projectId).sort((a, b) => a.createdAt - b.createdAt).map((r) => ({ ...r }));
  }

  private insertRecord(input: import('../client').ContextRecordInput, createdBy: ContextRecord['createdBy']): ContextRecord {
    this.project(input.projectId);
    const now = this.now();
    const body = input.body ?? '';
    const record: ContextRecord = {
      id: this.newId(), projectId: input.projectId, category: oneOf(input.category, CONTEXT_CATEGORIES, 'working', 'category'),
      kind: input.kind?.trim() || 'note', title: required(input.title, 'title', 'Title'), body, contentHash: contentHash(body),
      createdBy, version: 1, createdAt: now, updatedAt: now,
    };
    this.data().contextRecords.push(record);
    return record;
  }

  async createContextRecord(input: import('../client').ContextRecordInput): Promise<ContextRecord> {
    const record = this.insertRecord(input, 'human');
    this.log({ eventType: 'context.created', projectId: record.projectId, entityKind: 'context_record', entityId: record.id, description: `Added ${record.category} context: ${record.title}` });
    this.commit();
    return { ...record };
  }

  private record(id: Id): ContextRecord {
    return this.data().contextRecords.find((r) => r.id === id) ?? fail('not_found', 'Context record not found.');
  }

  async updateContextRecord(id: Id, patch: { title?: string; body?: string }, expectedVersion: number): Promise<ContextRecord> {
    const record = this.record(id);
    if (record.category === 'historical') fail('invalid_state', 'Historical records are not edited. Add a new record that corrects this one.');
    if (expectedVersion !== record.version) fail('conflict', 'This record was changed after you opened it. Reload it and reapply your edit.');
    if (patch.title !== undefined) record.title = required(patch.title, 'title', 'Title');
    if (patch.body !== undefined) {
      record.body = patch.body;
      record.contentHash = contentHash(patch.body);
    }
    record.version += 1;
    record.updatedAt = this.now();
    this.log({ eventType: 'context.updated', projectId: record.projectId, entityKind: 'context_record', entityId: id, description: `Edited ${record.category} context: ${record.title}` });
    this.commit();
    return { ...record };
  }

  async deleteContextRecord(id: Id): Promise<void> {
    const data = this.data();
    const record = this.record(id);
    if (record.category === 'historical') fail('invalid_state', 'Historical records are never removed. Add a new record that corrects this one.');
    data.contextRecords = data.contextRecords.filter((r) => r.id !== id);
    // A pending proposal to change it has nothing left to change.
    for (const proposal of data.proposals) {
      if (proposal.status === 'pending' && proposal.target.kind === 'record' && proposal.target.recordId === id) {
        proposal.status = 'withdrawn';
        proposal.decidedAt = this.now();
        proposal.decisionNote = 'The record was removed.';
      }
    }
    this.log({ eventType: 'context.deleted', projectId: record.projectId, entityKind: 'context_record', entityId: id, description: `Removed ${record.category} context: ${record.title}` });
    this.commit();
  }

  // ---- Repository documents ----------------------------------------------
  //
  // The file on disk is the document. Stored here is only where it is and what was last
  // seen of it (hash, size, modification time), as in the `context_document` table, so a
  // change made outside Prodometer can be noticed and recorded.

  private documentFiles(): DocumentFiles {
    return this.documents ?? fail('unavailable', 'Repository files are read by the dev server or the desktop app. This build has neither.');
  }

  private storedDocument(id: Id): StoredDocument {
    return this.data().contextDocuments.find((d) => d.id === id) ?? fail('not_found', 'Document not found.');
  }

  private documentView(stored: StoredDocument, checkedAt: number | null = stored.lastCheckedAt, outline: DocumentOutline | null = null): ContextDocument {
    const repository = this.data().repositories.find((r) => r.id === stored.repositoryId);
    return {
      id: stored.id, projectId: stored.projectId, repositoryId: stored.repositoryId, repositoryName: repository?.name ?? 'Unknown repository',
      path: stored.relativePath, kind: stored.kind, automatic: isAutomaticDocument(stored.relativePath), isMissing: stored.isMissing,
      size: stored.lastSeenSize, modifiedAt: stored.lastModifiedAt, lastCheckedAt: checkedAt, outline: stored.isMissing ? null : outline,
    };
  }

  private newDocument(repository: Repository, path: string, seen: DocumentFileInfo): StoredDocument {
    const now = this.now();
    const stored: StoredDocument = {
      id: this.newId(), projectId: repository.projectId, repositoryId: repository.id, relativePath: path, kind: documentKind(path),
      lastSeenHash: seen.hash, lastSeenSize: seen.size, lastModifiedAt: seen.modifiedAt, lastCheckedAt: now, isMissing: false, createdAt: now, updatedAt: now,
    };
    this.data().contextDocuments.push(stored);
    return stored;
  }

  /** Records what is on disk now. Returns true when something changed that must be saved. */
  private observe(stored: StoredDocument, seen: DocumentFileInfo | null): boolean {
    if (!seen) {
      if (stored.isMissing) return false;
      stored.isMissing = true;
      stored.updatedAt = this.now();
      return true;
    }
    if (!stored.isMissing && stored.lastSeenHash === seen.hash) return false;
    if (stored.lastSeenHash !== null && stored.lastSeenHash !== seen.hash) {
      const repository = this.data().repositories.find((r) => r.id === stored.repositoryId);
      this.log({
        eventType: 'context.document_changed', source: 'system', actorLabel: 'Prodometer', projectId: stored.projectId, entityKind: 'context_document', entityId: stored.id,
        description: `${stored.relativePath} in ${repository?.name ?? 'a repository'} was changed outside Prodometer`,
      });
    }
    Object.assign(stored, { lastSeenHash: seen.hash, lastSeenSize: seen.size, lastModifiedAt: seen.modifiedAt, lastCheckedAt: this.now(), isMissing: false, updatedAt: this.now() });
    return true;
  }

  private linkedRepositories(projectId: Id): Repository[] {
    this.project(projectId);
    return this.data().repositories.filter((r) => r.projectId === projectId && r.localPath);
  }

  async listContextDocuments(projectId: Id) {
    const repositories = this.linkedRepositories(projectId);
    const unreadable: Array<{ repositoryId: Id; repositoryName: string; reason: string }> = [];
    const checkedAt = this.now();
    // Outlines come from this scan and are only passed through: nothing of a file's text is stored.
    const outlines = new Map<string, DocumentOutline>();
    let changed = false;
    if (this.documents) {
      const workspaceId = this.registry.activeId;
      for (const repository of repositories) {
        let files: DocumentFileInfo[];
        try {
          files = await this.documents.scan(workspaceId, repository.id);
        } catch (error) {
          unreadable.push({ repositoryId: repository.id, repositoryName: repository.name, reason: error instanceof Error ? error.message : 'It could not be read.' });
          continue;
        }
        const seen = new Map(files.map((f) => [f.path, f]));
        for (const file of files) if (file.outline) outlines.set(`${repository.id}/${file.path}`, file.outline);
        const data = this.data();
        for (const stored of data.contextDocuments.filter((d) => d.repositoryId === repository.id)) {
          const file = seen.get(stored.relativePath) ?? null;
          seen.delete(stored.relativePath);
          if (!file && isAutomaticDocument(stored.relativePath)) {
            // Shown only because of where it was; gone from there, it is simply not shown.
            data.contextDocuments = data.contextDocuments.filter((d) => d.id !== stored.id);
            changed = true;
          } else if (this.observe(stored, file)) changed = true;
        }
        for (const [path, file] of seen) {
          if (!isAutomaticDocument(path)) continue;
          this.newDocument(repository, path, file);
          changed = true;
        }
      }
    }
    // Saved only when something changed, so that merely looking does not write.
    if (changed) this.commit();
    const order = (d: ContextDocument) => (d.kind === 'agents_md' ? 0 : d.path === 'README.md' ? 1 : 2);
    const documents = this.data()
      .contextDocuments.filter((d) => d.projectId === projectId)
      .map((d) => this.documentView(d, this.documents ? checkedAt : d.lastCheckedAt, outlines.get(`${d.repositoryId}/${d.relativePath}`) ?? null))
      .sort((a, b) => a.repositoryName.localeCompare(b.repositoryName) || order(a) - order(b) || a.path.localeCompare(b.path));
    return { documents, unreadable };
  }

  async listDocumentCandidates(projectId: Id) {
    const files = this.documentFiles();
    const workspaceId = this.registry.activeId;
    const candidates: Array<{ repositoryId: Id; repositoryName: string; path: string }> = [];
    for (const repository of this.linkedRepositories(projectId)) {
      let found: DocumentFileInfo[];
      try {
        found = await files.scan(workspaceId, repository.id);
      } catch {
        continue;
      }
      const shown = new Set(this.data().contextDocuments.filter((d) => d.repositoryId === repository.id).map((d) => d.relativePath));
      for (const file of found) {
        if (!shown.has(file.path) && !isAutomaticDocument(file.path)) candidates.push({ repositoryId: repository.id, repositoryName: repository.name, path: file.path });
      }
    }
    return candidates;
  }

  async addContextDocument(repositoryId: Id, path: string): Promise<ContextDocument> {
    const files = this.documentFiles();
    const repository = this.data().repositories.find((r) => r.id === repositoryId) ?? fail('not_found', 'Repository not found.');
    const relativePath = checkDocumentPath(path);
    if (this.data().contextDocuments.some((d) => d.repositoryId === repositoryId && d.relativePath === relativePath)) {
      fail('conflict', `${relativePath} is already shown.`, 'path');
    }
    const file = (await files.read(this.registry.activeId, repositoryId, relativePath)) ?? fail('not_found', `${relativePath} is not in ${repository.name}.`, 'path');
    const stored = this.newDocument(repository, relativePath, file);
    this.log({ eventType: 'context.document_added', projectId: repository.projectId, entityKind: 'context_document', entityId: stored.id, description: `Added ${relativePath} from ${repository.name} to the project's context` });
    this.commit();
    return this.documentView(stored);
  }

  async removeContextDocument(id: Id): Promise<void> {
    const stored = this.storedDocument(id);
    if (isAutomaticDocument(stored.relativePath)) {
      fail('invalid_state', `${stored.relativePath} is shown because of where it is in the repository (an instruction file, README.md or docs/), so it cannot be removed here.`);
    }
    const data = this.data();
    const repository = data.repositories.find((r) => r.id === stored.repositoryId);
    data.contextDocuments = data.contextDocuments.filter((d) => d.id !== id);
    this.log({ eventType: 'context.document_removed', projectId: stored.projectId, entityKind: 'context_document', entityId: id, description: `Stopped showing ${stored.relativePath} from ${repository?.name ?? 'a repository'}. The file was not touched.` });
    this.commit();
  }

  async readContextDocument(id: Id): Promise<ContextDocumentContent> {
    const files = this.documentFiles();
    const stored = this.storedDocument(id);
    const file = await files.read(this.registry.activeId, stored.repositoryId, stored.relativePath);
    if (this.observe(stored, file)) this.commit();
    if (!file) fail('not_found', `${stored.relativePath} is not in the repository any more.`);
    return { document: this.documentView(stored), content: file!.content, hash: file!.hash, lineEndings: file!.lineEndings };
  }

  async saveContextDocument(id: Id, content: string, expectedHash: string): Promise<ContextDocumentContent> {
    const files = this.documentFiles();
    const stored = this.storedDocument(id);
    if (expectedHash.length === 0) fail('invalid_input', 'Open the file before saving it.');
    // The server refuses the write if the file is no longer what this edit started from.
    const saved = await files.write(this.registry.activeId, stored.repositoryId, stored.relativePath, content, expectedHash);
    Object.assign(stored, { lastSeenHash: saved.hash, lastSeenSize: saved.size, lastModifiedAt: saved.modifiedAt, lastCheckedAt: this.now(), isMissing: false, updatedAt: this.now() });
    const repository = this.data().repositories.find((r) => r.id === stored.repositoryId);
    this.log({ eventType: 'context.document_saved', projectId: stored.projectId, entityKind: 'context_document', entityId: id, description: `Edited ${stored.relativePath} in ${repository?.name ?? 'a repository'} and saved it to disk` });
    this.commit();
    return { document: this.documentView(stored), content, hash: saved.hash, lineEndings: saved.lineEndings };
  }

  private proposalView(proposal: StoredProposal): ContextProposal {
    let currentContent = proposal.baseContent;
    if (proposal.target.kind === 'record') {
      const recordId = proposal.target.recordId;
      currentContent = this.data().contextRecords.find((r) => r.id === recordId)?.body ?? '';
    }
    const hasConflict = proposal.status === 'pending' && proposal.target.kind === 'record' && currentContent !== proposal.baseContent;
    return { ...proposal, target: { ...proposal.target }, currentContent, hasConflict };
  }

  async listProposals(options: { projectId?: Id; status?: ContextProposal['status'] } = {}): Promise<ContextProposal[]> {
    return this.data()
      .proposals.filter((p) => (!options.projectId || p.projectId === options.projectId) && (!options.status || p.status === options.status))
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((p) => this.proposalView(p));
  }

  async decideProposal(id: Id, decision: 'approve' | 'reject', options: { editedContent?: string; note?: string } = {}): Promise<ContextProposal> {
    const proposal = this.data().proposals.find((p) => p.id === id) ?? fail('not_found', 'Proposal not found.');
    if (proposal.status !== 'pending') fail('invalid_state', `This proposal was already ${proposal.status}.`);
    const view = this.proposalView(proposal);
    const what = proposal.target.kind === 'document' ? proposal.target.path : proposal.target.title;

    if (decision === 'reject') {
      proposal.status = 'rejected';
    } else {
      if (proposal.target.kind === 'document') {
        fail('unavailable', 'Changing a file in a repository needs the desktop application. This browser preview has no file access.');
      }
      // The target changed after the proposal was made: never overwrite it blindly.
      if (view.hasConflict && options.editedContent === undefined) {
        fail('conflict', 'The text changed after this proposal was made. Review the current text and approve a merged version, or reject the proposal.');
      }
      const content = options.editedContent ?? proposal.proposedContent;
      if (proposal.target.kind === 'record') {
        const record = this.record(proposal.target.recordId);
        record.body = content;
        record.contentHash = contentHash(content);
        record.version += 1;
        record.updatedAt = this.now();
      } else if (proposal.target.kind === 'new_record') {
        this.insertRecord({ projectId: proposal.projectId, category: 'persistent', title: proposal.target.title, body: content }, 'agent');
      }
      proposal.status = 'approved';
    }
    proposal.decisionNote = options.note?.trim() || null;
    proposal.decidedAt = this.now();
    const edited = decision === 'approve' && options.editedContent !== undefined && options.editedContent !== proposal.proposedContent ? ' with edits' : '';
    this.log({
      eventType: decision === 'approve' ? 'context.proposal_approved' : 'context.proposal_rejected', projectId: proposal.projectId, entityKind: 'proposal', entityId: id,
      description: `You ${decision === 'approve' ? 'approved' : 'rejected'} ${proposal.proposedBy}'s change to ${what}${edited}`,
    });
    this.commit();
    return this.proposalView(proposal);
  }

  // ---- Agents -------------------------------------------------------------

  async listAgentSessions(projectId?: Id): Promise<AgentSession[]> {
    const order = { blocked: 0, awaiting_review: 1, working: 2, stale: 3, idle: 4, completed: 5, ended: 6 };
    return this.data()
      .sessions.filter((s) => !projectId || s.projectId === projectId)
      .map((s) => this.sessionView(s))
      .sort((a, b) => order[a.state] - order[b.state] || b.lastSeenAt - a.lastSeenAt);
  }

  async listScopeOverlaps(projectId: Id) {
    const scopes = this.data()
      .sessions.filter((s) => s.projectId === projectId && s.endedAt === null)
      .flatMap((s) => s.scopes.map((path) => ({ sessionId: s.id, repositoryId: s.repositoryId, segments: normalizeScope(path) })));
    return findOverlaps(scopes);
  }

  async endAgentSession(id: Id, releaseTasks: boolean): Promise<void> {
    const session = this.data().sessions.find((s) => s.id === id) ?? fail('not_found', 'Session not found.');
    if (session.endedAt === null) session.endedAt = this.now();
    if (releaseTasks) {
      for (const task of this.data().tasks) {
        if (task.assignee?.kind === 'agent' && task.assignee.sessionId === id && task.status !== 'done') {
          task.assignee = null;
          this.touch(task);
        }
      }
      session.taskId = null;
    }
    this.log({ eventType: 'agent.session_ended', projectId: session.projectId, entityKind: 'agent_session', entityId: id, description: `You ended ${session.agentName}'s session${releaseTasks ? ' and released its tasks' : ''}` });
    this.commit();
  }

  async listCredentials(): Promise<AgentCredential[]> {
    return this.data().credentials.map(({ tokenHash: _tokenHash, ...rest }) => ({ ...rest }));
  }

  async createCredential(input: import('../client').CredentialInput): Promise<{ credential: AgentCredential; token: string }> {
    const label = required(input.label, 'label', 'Label');
    if (input.projectIds) for (const projectId of input.projectIds) this.project(projectId);
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = `hst_${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    const credential: AgentCredential = {
      id: this.newId(), label, tokenHint: `${token.slice(0, 10)}…`, access: oneOf(input.access, ['read_only', 'standard'] as const, 'standard', 'access'),
      projectIds: input.projectIds ? [...input.projectIds] : null, createdAt: this.now(), lastUsedAt: null, revokedAt: null,
    };
    // Only a hash is kept. The token itself is returned once and never stored.
    this.data().credentials.push({ ...credential, tokenHash: contentHash(token) });
    this.log({ eventType: 'agent.credential_created', projectId: null, entityKind: 'agent_credential', entityId: credential.id, description: `Created agent credential "${label}"` });
    this.commit();
    return { credential, token };
  }

  async revokeCredential(id: Id): Promise<void> {
    const credential = this.data().credentials.find((c) => c.id === id) ?? fail('not_found', 'Credential not found.');
    if (credential.revokedAt === null) {
      credential.revokedAt = this.now();
      this.log({ eventType: 'agent.credential_revoked', projectId: null, entityKind: 'agent_credential', entityId: id, description: `Revoked agent credential "${credential.label}"` });
      this.commit();
    }
  }

  // ---- Search -------------------------------------------------------------

  async search(text: string, limit = 20): Promise<SearchResult[]> {
    const data = this.data();
    const names = new Map(data.projects.map((p) => [p.id, p.name]));
    const found: Array<SearchResult & { score: number }> = [];
    const consider = (base: Omit<SearchResult, 'excerpt' | 'projectName'>, item: Searchable) => {
      const score = matchScore(text, item);
      if (score === null) return;
      found.push({ ...base, projectName: base.projectId ? (names.get(base.projectId) ?? null) : null, excerpt: excerpt(text, item), score });
    };

    for (const p of data.projects) {
      consider({ kind: 'project', id: p.id, projectId: p.id, displayId: p.key, title: p.name }, { title: p.name, displayId: p.key, other: [p.description, p.businessPurpose] });
    }
    for (const stored of data.tasks) {
      const task = this.toTask(stored);
      consider({ kind: 'task', id: task.id, projectId: task.projectId, displayId: task.displayId, title: task.title }, { title: task.title, displayId: task.displayId, other: [task.description, task.acceptanceCriteria] });
    }
    for (const comm of data.communications) {
      consider({ kind: 'communication', id: comm.id, projectId: comm.projectId, displayId: null, title: comm.subject }, { title: comm.subject, other: [comm.body, comm.counterpart] });
    }
    for (const record of data.contextRecords) {
      consider({ kind: 'context', id: record.id, projectId: record.projectId, displayId: null, title: record.title }, { title: record.title, other: [record.body] });
    }

    const order: Record<SearchKind, number> = { project: 0, task: 1, context: 2, communication: 3 };
    return found
      .sort((a, b) => b.score - a.score || order[a.kind] - order[b.kind] || a.title.localeCompare(b.title))
      .slice(0, Math.max(0, limit))
      .map(({ score: _score, ...result }) => result);
  }

  // ---- Overview -----------------------------------------------------------

  async getOverview(): Promise<Overview> {
    this.commit();
    const data = this.data();
    const today = this.today();
    const projects = await this.listProjects();
    const names = new Map(data.projects.map((p) => [p.id, p.name]));
    const visible = new Set(projects.map((p) => p.project.id));

    const priorities: PriorityItem[] = [];
    for (const stored of data.tasks) {
      if (!visible.has(stored.projectId)) continue;
      const attention = assessAttention(stored, today);
      if (attention) priorities.push({ task: this.toTask(stored), projectName: names.get(stored.projectId) ?? '', ...attention });
    }
    priorities.sort((a, b) => compareAttention({ score: a.score, dueDate: a.task.dueDate, priority: a.task.priority }, { score: b.score, dueDate: b.task.dueDate, priority: b.task.priority }) || (a.task.rank < b.task.rank ? -1 : 1));

    const open = await this.listNotifications();
    const sessions = (await this.listAgentSessions()).filter((s) => s.state !== 'ended' && s.state !== 'completed' && visible.has(s.projectId));
    const activity = await this.listActivity({}, null, 8);
    const year = today.slice(0, 4);

    return {
      projects,
      priorities: priorities.slice(0, 8),
      notifications: open.slice(0, 6),
      openNotificationCount: open.length,
      agents: sessions.map((s) => ({ ...s, projectName: names.get(s.projectId) ?? '' })),
      recentActivity: activity.items,
      value: await this.getValueSummary({ start: `${year}-01-01`, end: `${year}-12-31` }),
    };
  }

  // ---- Development helpers ------------------------------------------------

  /**
   * Simulates what agents do through MCP. Used by the sample data and by tests. None of
   * this is reachable from the interface; in the real application these actions arrive
   * from an authenticated agent, never from the UI.
   */
  readonly dev = {
    registerSession: (input: { projectId: Id; agentName: string; clientName?: string; repositoryId?: Id | null; scopes?: string[]; intendedScope?: string; reportedStatus?: ReportedStatus; statusNote?: string; lastSeenAgoMillis?: number }): Id => {
      const project = this.project(input.projectId);
      const now = this.now();
      const session: StoredSession = {
        id: this.newId(), projectId: project.id, agentName: input.agentName, clientName: input.clientName ?? 'Claude Code', repositoryId: input.repositoryId ?? null,
        workingDirectory: null, taskId: null, intendedScope: input.intendedScope ?? '', reportedStatus: input.reportedStatus ?? 'idle', statusNote: input.statusNote ?? '',
        scopes: input.scopes ?? [], startedAt: now - (input.lastSeenAgoMillis ?? 0), lastSeenAt: now - (input.lastSeenAgoMillis ?? 0), endedAt: null,
      };
      this.data().sessions.push(session);
      this.log({ eventType: 'agent.registered', source: 'agent', actorLabel: session.agentName, projectId: project.id, entityKind: 'agent_session', entityId: session.id, description: `${session.agentName} registered a session` });
      this.commit();
      return session.id;
    },

    /** Mirrors task_claim.sql: succeeds only for an unassigned, unblocked, claimable task with no unfinished dependency. */
    claimTask: (taskId: Id, sessionId: Id): boolean => {
      const data = this.data();
      const task = this.storedTask(taskId);
      const session = data.sessions.find((s) => s.id === sessionId) ?? fail('not_found', 'Session not found.');
      const unmet = data.dependencies.some((d) => d.taskId === taskId && data.tasks.find((t) => t.id === d.dependsOnTaskId)?.status !== 'done');
      if (task.assignee !== null || task.isBlocked || !['backlog', 'todo', 'in_progress'].includes(task.status) || unmet) return false;
      task.assignee = { kind: 'agent', sessionId };
      if (task.status !== 'in_progress') this.setStatus(task, 'in_progress');
      this.touch(task);
      session.taskId = taskId;
      session.reportedStatus = 'working';
      session.lastSeenAt = this.now();
      this.log({ eventType: 'task.claimed', source: 'agent', actorLabel: session.agentName, projectId: task.projectId, entityKind: 'task', entityId: taskId, description: `${session.agentName} claimed ${this.toTask(task).displayId}` });
      this.commit();
      return true;
    },

    reportProgress: (taskId: Id, sessionId: Id, note: string): void => {
      const task = this.storedTask(taskId);
      const session = this.data().sessions.find((s) => s.id === sessionId) ?? fail('not_found', 'Session not found.');
      session.lastSeenAt = this.now();
      this.data().comments.push({ id: this.newId(), taskId, kind: 'progress', authorKind: 'agent', authorLabel: session.agentName, body: note, createdAt: this.now(), anchor: null });
      this.log({ eventType: 'agent.progress', source: 'agent', actorLabel: session.agentName, projectId: task.projectId, entityKind: 'task', entityId: taskId, description: `${session.agentName} reported progress on ${this.toTask(task).displayId}` });
      this.commit();
    },

    reportBlocker: (taskId: Id, sessionId: Id, reason: string): void => {
      const task = this.storedTask(taskId);
      const session = this.data().sessions.find((s) => s.id === sessionId) ?? fail('not_found', 'Session not found.');
      task.isBlocked = true;
      task.blockedReason = reason;
      session.reportedStatus = 'blocked';
      session.lastSeenAt = this.now();
      this.touch(task);
      this.data().comments.push({ id: this.newId(), taskId, kind: 'blocker', authorKind: 'agent', authorLabel: session.agentName, body: reason, createdAt: this.now(), anchor: null });
      this.log({ eventType: 'agent.blocker', source: 'agent', actorLabel: session.agentName, projectId: task.projectId, entityKind: 'task', entityId: taskId, description: `${session.agentName} reported a blocker on ${this.toTask(task).displayId}` });
      this.commit();
    },

    /** An agent can take a task as far as In Review and no further. */
    submitForReview: (taskId: Id, sessionId: Id, summary: string, focus: ReviewFocus[] = []): void => {
      const task = this.storedTask(taskId);
      const session = this.data().sessions.find((s) => s.id === sessionId) ?? fail('not_found', 'Session not found.');
      if (task.assignee?.kind !== 'agent' || task.assignee.sessionId !== sessionId) fail('forbidden', 'Submitting for review is only allowed for the session that has claimed the task.');
      if (task.status !== 'in_progress') fail('invalid_state', 'Only a task that is In Progress can be submitted for review.');
      const checked = checkFocus(focus);
      this.setStatus(task, 'in_review');
      task.reviewSummary = summary;
      const data = this.data();
      data.reviewFocus = [...data.reviewFocus.filter((f) => f.taskId !== taskId), ...checked.map((f) => ({ taskId, ...f }))];
      task.rank = rankBetween(this.lastRank('in_review', taskId), null);
      session.reportedStatus = 'awaiting_review';
      session.lastSeenAt = this.now();
      this.touch(task);
      this.log({ eventType: 'task.submitted', source: 'agent', actorLabel: session.agentName, projectId: task.projectId, entityKind: 'task', entityId: taskId, description: `${session.agentName} submitted ${this.toTask(task).displayId} for review` });
      this.commit();
    },

    propose: (input: { projectId: Id; sessionId: Id; target: ContextProposal['target']; proposedContent: string; rationale?: string; baseContent?: string }): Id => {
      const session = this.data().sessions.find((s) => s.id === input.sessionId) ?? fail('not_found', 'Session not found.');
      session.lastSeenAt = this.now();
      let baseContent = input.baseContent ?? '';
      if (input.target.kind === 'record') baseContent = input.baseContent ?? this.record(input.target.recordId).body;
      const proposal: StoredProposal = {
        id: this.newId(), projectId: input.projectId, target: input.target, proposedContent: input.proposedContent, baseContent,
        rationale: input.rationale ?? '', status: 'pending', proposedBy: session.agentName, decisionNote: null, createdAt: this.now(), decidedAt: null,
      };
      this.data().proposals.push(proposal);
      const what = input.target.kind === 'document' ? input.target.path : input.target.title;
      this.log({ eventType: 'context.proposed', source: 'agent', actorLabel: session.agentName, projectId: input.projectId, entityKind: 'proposal', entityId: proposal.id, description: `${session.agentName} proposed a change to ${what}` });
      this.commit();
      return proposal.id;
    },

    recordEvent: (event: Pick<ActivityEvent, 'eventType' | 'source' | 'actorLabel' | 'projectId' | 'description'>): void => {
      this.log({ ...event, entityKind: null, entityId: null });
      this.commit();
    },
  };
}
