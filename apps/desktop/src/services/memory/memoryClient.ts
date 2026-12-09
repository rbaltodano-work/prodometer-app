// In-browser stand-in for the Houston backend.
//
// It implements HoustonClient against a key-value store (localStorage in the browser, a
// Map in tests) so the interface can be built and used before the Rust core and desktop
// shell exist. It is a development double, not the product's backend:
//
//   * it has no Git, GitHub, MCP or file access, and says so through `capabilities()`;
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
  Communication,
  ContextProposal,
  ContextRecord,
  Id,
  IsoDate,
  Milestone,
  Notification,
  NotificationKind,
  Overview,
  PriorityItem,
  Project,
  ProjectDetail,
  ProjectSummary,
  Repository,
  Task,
  TaskComment,
  TaskDetail,
  TaskLink,
  TaskStatus,
  ValueEntry,
  ValueSummary,
  Workspace,
} from '../../domain/types';
import { CHANNELS, CONTEXT_CATEGORIES, PRIORITIES, PROGRESS_METHODS, PROJECT_STATUSES, TASK_STATUSES, VALUE_CATEGORIES } from '../../domain/types';
import { HoustonError, type HoustonClient, type ProjectInput, type TaskInput, type ValueEntryInput } from '../client';
import {
  assessAttention,
  compareAttention,
  computeProgress,
  daysUntil,
  deriveSessionState,
  findOverlaps,
  isActiveState,
  isValidDate,
  localDate,
  normalizeScope,
  rankBetween,
  summarizeValue,
  type ReportedStatus,
} from './rules';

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
  proposals: StoredProposal[];
  sessions: StoredSession[];
  credentials: Array<AgentCredential & { tokenHash: string }>;
  activity: ActivityEvent[];
  notifications: StoredNotification[];
  communications: StoredCommunication[];
  communicationTasks: Array<{ communicationId: Id; taskId: Id }>;
  valueEntries: ValueEntry[];
}

interface Registry {
  workspaces: Workspace[];
  activeId: Id;
}

const REGISTRY_KEY = 'houston.registry.v1';
const workspaceKey = (id: Id) => `houston.workspace.v1.${id}`;

const emptyWorkspace = (): WorkspaceData => ({
  projects: [], taskCounters: {}, repositories: [], milestones: [], tasks: [], checklist: [], comments: [], links: [],
  dependencies: [], contextRecords: [], proposals: [], sessions: [], credentials: [], activity: [], notifications: [],
  communications: [], communicationTasks: [], valueEntries: [],
});

const fail = (code: HoustonError['code'], message: string, field?: string): never => {
  throw new HoustonError(code, message, field);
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

const PROJECT_STATUS_ORDER = ['active', 'planning', 'on_hold', 'maintenance', 'completed', 'archived'];

export interface MemoryClientOptions {
  store?: KeyValueStore;
  now?: () => number;
  newId?: () => Id;
}

export class MemoryClient implements HoustonClient {
  private readonly store: KeyValueStore;
  private readonly now: () => number;
  private readonly newId: () => Id;
  private registry: Registry;
  private readonly cache = new Map<Id, WorkspaceData>();

  constructor(options: MemoryClientOptions = {}) {
    this.store = options.store ?? memoryStore();
    this.now = options.now ?? (() => Date.now());
    this.newId = options.newId ?? (() => crypto.randomUUID());
    this.registry = this.loadRegistry();
  }

  // ---- Storage ------------------------------------------------------------

  private loadRegistry(): Registry {
    const raw = this.store.getItem(REGISTRY_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Registry;
        if (Array.isArray(parsed.workspaces) && parsed.workspaces.some((w) => w.id === parsed.activeId)) return parsed;
      } catch {
        // Fall through and start fresh; the unreadable value is left in place under its key.
      }
    }
    const first: Workspace = { id: this.newId(), name: 'Personal', createdAt: this.now(), archivedAt: null };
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
    return { backend: 'browser-preview', localGit: false, github: false, mcp: false, repositoryFiles: false };
  }

  // ---- Workspaces ---------------------------------------------------------

  async listWorkspaces() {
    return { workspaces: structuredClone(this.registry.workspaces), activeId: this.registry.activeId };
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
    const workspace: Workspace = { id: this.newId(), name: this.checkWorkspaceName(name), createdAt: this.now(), archivedAt: null };
    this.registry.workspaces.push(workspace);
    this.saveRegistry();
    return { ...workspace };
  }

  private workspace(id: Id): Workspace {
    return this.registry.workspaces.find((w) => w.id === id) ?? fail('not_found', 'Workspace not found.');
  }

  async renameWorkspace(id: Id, name: string): Promise<Workspace> {
    const workspace = this.workspace(id);
    workspace.name = this.checkWorkspaceName(name, id);
    this.saveRegistry();
    return { ...workspace };
  }

  async archiveWorkspace(id: Id): Promise<void> {
    const workspace = this.workspace(id);
    const others = this.registry.workspaces.filter((w) => w.id !== id && w.archivedAt === null);
    if (others.length === 0) fail('invalid_state', 'The only workspace cannot be archived. Create another one first.');
    workspace.archivedAt = this.now();
    if (this.registry.activeId === id) this.registry.activeId = others[0]!.id;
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
      .sort((a, b) => PROJECT_STATUS_ORDER.indexOf(a.status) - PROJECT_STATUS_ORDER.indexOf(b.status) || a.name.localeCompare(b.name))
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
  }

  async createProject(input: ProjectInput): Promise<ProjectDetail> {
    const now = this.now();
    const project: Project = {
      id: this.newId(), key: '', name: '', description: '', businessPurpose: '', status: 'planning', priority: 'medium',
      startDate: null, targetDate: null, progressMethod: 'manual', manualProgressPct: null, version: 1, createdAt: now, updatedAt: now,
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
    for (const task of data.tasks) if (task.repositoryId === id) task.repositoryId = null;
    this.log({ eventType: 'repository.removed', projectId: repository.projectId, entityKind: 'repository', entityId: id, description: `Removed repository ${repository.name}. Files on disk were not touched.` });
    this.commit();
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
      comments: data.comments.filter((c) => c.taskId === id).sort((a, b) => a.createdAt - b.createdAt).map((c) => ({ ...c })),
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
    if (above && below && above.rank < below.rank) rank = rankBetween(above.rank, below.rank);
    else if (above) {
      // The view may be out of date: place directly after `above`, before whatever follows it now.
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
      if (!trimmed) fail('invalid_input', 'Say what needs to change.', 'note');
      this.setStatus(task, 'in_progress');
      task.reviewState = 'changes_requested';
      task.reviewNote = trimmed;
      task.rank = rankBetween(this.lastRank('in_progress', id), null);
      this.log({ eventType: 'task.changes_requested', projectId: task.projectId, entityKind: 'task', entityId: id, description: `You requested changes on ${view.displayId}` });
    }
    if (trimmed) {
      this.data().comments.push({ id: this.newId(), taskId: id, kind: 'review', authorKind: 'human', authorLabel: 'You', body: trimmed, createdAt: this.now() });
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
      id: this.newId(), taskId, kind: 'comment', authorKind: 'human', authorLabel: 'You', body: required(body, 'body', 'Comment'), createdAt: this.now(),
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
      this.data().comments.push({ id: this.newId(), taskId, kind: 'progress', authorKind: 'agent', authorLabel: session.agentName, body: note, createdAt: this.now() });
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
      this.data().comments.push({ id: this.newId(), taskId, kind: 'blocker', authorKind: 'agent', authorLabel: session.agentName, body: reason, createdAt: this.now() });
      this.log({ eventType: 'agent.blocker', source: 'agent', actorLabel: session.agentName, projectId: task.projectId, entityKind: 'task', entityId: taskId, description: `${session.agentName} reported a blocker on ${this.toTask(task).displayId}` });
      this.commit();
    },

    /** An agent can take a task as far as In Review and no further. */
    submitForReview: (taskId: Id, sessionId: Id, summary: string): void => {
      const task = this.storedTask(taskId);
      const session = this.data().sessions.find((s) => s.id === sessionId) ?? fail('not_found', 'Session not found.');
      if (task.assignee?.kind !== 'agent' || task.assignee.sessionId !== sessionId) fail('forbidden', 'Submitting for review is only allowed for the session that has claimed the task.');
      if (task.status !== 'in_progress') fail('invalid_state', 'Only a task that is In Progress can be submitted for review.');
      this.setStatus(task, 'in_review');
      task.reviewSummary = summary;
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
