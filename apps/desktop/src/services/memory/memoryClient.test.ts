import { describe, expect, it } from 'vitest';
import { PROJECT_STATUSES } from '../../domain/types';
import { ProdometerError } from '../client';
import { MemoryClient, memoryStore, type KeyValueStore } from './memoryClient';

const START = Date.UTC(2026, 11, 9, 15, 0, 0);

function setup(store: KeyValueStore = memoryStore()) {
  let now = START;
  let seq = 0;
  const client = new MemoryClient({ store, now: () => now, newId: () => `id-${String(++seq).padStart(5, '0')}-${Math.random().toString(36).slice(2, 8)}` });
  return { client, store, advance: (ms: number) => (now += ms) };
}

async function withProject(store?: KeyValueStore) {
  const ctx = setup(store);
  const project = await ctx.client.createProject({ name: 'Parcel Atlas', key: 'atlas' });
  return { ...ctx, project: project.project };
}

async function refusal(promise: Promise<unknown>): Promise<ProdometerError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProdometerError) return error;
    throw error;
  }
  throw new Error('expected the call to be refused');
}

describe('project order', () => {
  it('lists projects by stage: active, on hold, maintenance, planning, archived, completed', async () => {
    const { client } = setup();
    const stages = ['completed', 'planning', 'archived', 'maintenance', 'on_hold', 'active'] as const;
    for (const [i, status] of stages.entries()) await client.createProject({ name: `Project ${status}`, key: `P${i}`, status });
    expect((await client.listProjects({ includeArchived: true })).map((p) => p.project.status)).toEqual([
      'active', 'on_hold', 'maintenance', 'planning', 'archived', 'completed',
    ]);
    expect(PROJECT_STATUSES).toEqual(['active', 'on_hold', 'maintenance', 'planning', 'archived', 'completed']);
  });
});

describe('workspaces', () => {
  it('keeps each workspace under its own storage key and shares nothing', async () => {
    const { client, store } = setup();
    const { activeId: personal } = await client.listWorkspaces();
    await client.createProject({ name: 'Home lab', key: 'LAB' });

    const work = await client.createWorkspace('Work');
    await client.switchWorkspace(work.id);
    expect(await client.listProjects()).toEqual([]);
    await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });

    expect(store.getItem(`prodometer.workspace.v1.${work.id}`)).toContain('Parcel Atlas');
    expect(store.getItem(`prodometer.workspace.v1.${work.id}`)).not.toContain('Home lab');
    expect(store.getItem(`prodometer.workspace.v1.${personal}`)).not.toContain('Parcel Atlas');

    await client.switchWorkspace(personal);
    expect((await client.listProjects()).map((p) => p.project.name)).toEqual(['Home lab']);
  });

  it('can be created, renamed, archived and restored', async () => {
    const { client } = setup();
    const work = await client.createWorkspace('Work');
    expect((await refusal(client.createWorkspace('work'))).code).toBe('conflict');
    await client.renameWorkspace(work.id, 'Day job');
    await client.switchWorkspace(work.id);
    await client.archiveWorkspace(work.id);
    const { workspaces, activeId } = await client.listWorkspaces();
    expect(activeId).not.toBe(work.id);
    expect(workspaces.find((w) => w.id === work.id)?.archivedAt).not.toBeNull();
    expect((await refusal(client.switchWorkspace(work.id))).code).toBe('invalid_state');
    expect((await refusal(client.archiveWorkspace(activeId))).code).toBe('invalid_state');
    await client.restoreWorkspace(work.id);
    await client.switchWorkspace(work.id);
  });

  it('has an icon that follows its name until one is chosen', async () => {
    const { client, store } = setup();
    const iconOf = async (id: string) => (await client.listWorkspaces()).workspaces.find((w) => w.id === id)?.icon;
    const first = (await client.listWorkspaces()).activeId;
    expect(await iconOf(first)).toBe('user'); // "Personal"
    const work = await client.createWorkspace('Work');
    expect(work.icon).toBe('briefcase');
    expect((await client.createWorkspace('Home')).icon).toBe('home');

    // No icon chosen: renaming changes it. Chosen: renaming keeps it.
    expect((await client.renameWorkspace(work.id, 'School')).icon).toBe('school');
    expect((await client.setWorkspaceIcon(work.id, 'rocket')).icon).toBe('rocket');
    expect((await client.renameWorkspace(work.id, 'Travel')).icon).toBe('rocket');
    expect(await iconOf(work.id)).toBe('rocket');

    const wrong = await refusal(client.setWorkspaceIcon(work.id, '<svg>'));
    expect([wrong.code, wrong.field]).toEqual(['invalid_input', 'icon']);
    expect((await refusal(client.setWorkspaceIcon('missing', 'star'))).code).toBe('not_found');

    // The icon's colour is none until one is chosen, then a folder colour; it is kept through a rename.
    expect(work.color).toBeNull();
    expect((await client.setWorkspaceColor(work.id, 'teal')).color).toBe('teal');
    expect((await client.renameWorkspace(work.id, 'Travel')).color).toBe('teal');
    const badColor = await refusal(client.setWorkspaceColor(work.id, '#84aefa'));
    expect([badColor.code, badColor.field]).toEqual(['invalid_input', 'color']);
    expect((await refusal(client.setWorkspaceColor('missing', 'red'))).code).toBe('not_found');

    // It is kept across a restart, and a registry saved before icons existed still loads.
    const reopened = (await setup(store).client.listWorkspaces()).workspaces.find((w) => w.id === work.id);
    expect([reopened?.icon, reopened?.color]).toEqual(['rocket', 'teal']);
    const saved = JSON.parse(store.getItem('prodometer.registry.v1') ?? '{}') as { workspaces: Array<Record<string, unknown>> };
    for (const w of saved.workspaces) {
      delete w.icon;
      delete w.color;
    }
    store.setItem('prodometer.registry.v1', JSON.stringify(saved));
    const older = (await setup(store).client.listWorkspaces()).workspaces;
    expect(older.find((w) => w.id === first)?.icon).toBe('user');
    expect(older.find((w) => w.id === work.id)?.icon).toBe('plane'); // "Travel"
    expect(older.find((w) => w.id === work.id)?.color).toBeNull();
  });

  it('can be removed for good, once its name is typed, but never the last open one', async () => {
    const { client, store } = setup();
    const personal = (await client.listWorkspaces()).activeId;
    const work = await client.createWorkspace('Work');
    await client.switchWorkspace(work.id);
    await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
    expect(store.getItem(`prodometer.workspace.v1.${work.id}`)).toContain('Parcel Atlas');

    const wrong = await refusal(client.removeWorkspace(work.id, 'work'));
    expect(wrong.code).toBe('invalid_input');
    expect(wrong.field).toBe('confirmName');
    expect((await client.listWorkspaces()).workspaces).toHaveLength(2);

    // Removing the open workspace opens another, and its data is gone from storage.
    await client.removeWorkspace(work.id, 'Work');
    const { workspaces, activeId } = await client.listWorkspaces();
    expect(workspaces.map((w) => w.id)).toEqual([personal]);
    expect(activeId).toBe(personal);
    expect(store.getItem(`prodometer.workspace.v1.${work.id}`)).toBeNull();
    expect(await client.listProjects()).toEqual([]);

    expect((await refusal(client.removeWorkspace(personal, 'Personal'))).code).toBe('invalid_state');
    expect((await refusal(client.removeWorkspace('missing', 'x'))).code).toBe('not_found');
  });

  it('survives a restart', async () => {
    const first = await withProject();
    await first.client.createTask({ projectId: first.project.id, title: 'Still here' });
    const second = setup(first.store);
    expect((await second.client.listProjects())[0]?.project.name).toBe('Parcel Atlas');
    expect((await second.client.listTasks())[0]?.title).toBe('Still here');
  });
});

describe('projects', () => {
  it('can exist with no repository or with several', async () => {
    const { client, project } = await withProject();
    expect((await client.getProject(project.id)).repositories).toEqual([]);
    await client.addRepository(project.id, { name: 'web', role: 'frontend', localPath: '/work/atlas-web' });
    await client.addRepository(project.id, { name: 'api', role: 'backend', remoteUrl: 'https://example.invalid/atlas-api.git' });
    expect((await client.getProject(project.id)).repositoryCount).toBe(2);
    expect((await refusal(client.addRepository(project.id, { name: 'dup', localPath: '/work/atlas-web' }))).code).toBe('conflict');
    expect((await refusal(client.addRepository(project.id, { name: 'nowhere' }))).field).toBe('localPath');
  });

  it('validates keys and refuses duplicates', async () => {
    const { client } = await withProject();
    expect((await refusal(client.createProject({ name: 'Other', key: 'atlas' }))).code).toBe('conflict');
    expect((await refusal(client.createProject({ name: 'Bad', key: '1x' }))).field).toBe('key');
    expect((await refusal(client.createProject({ name: ' ', key: 'OK' }))).field).toBe('name');
  });

  it('states how progress was produced and never defaults to task counts', async () => {
    const { client, project } = await withProject();
    await client.createTask({ projectId: project.id, title: 'One' });
    expect((await client.getProject(project.id)).progress).toEqual({ percent: null, method: 'manual', basis: 'No progress entered yet' });

    const a = await client.addMilestone(project.id, { title: 'Search', weight: 1 });
    await client.addMilestone(project.id, { title: 'Import', weight: 3 });
    await client.setMilestoneCompleted(a.id, true);
    const byMilestones = await client.updateProject(project.id, { progressMethod: 'milestones' });
    expect(byMilestones.progress.percent).toBe(25);
    expect(byMilestones.progress.basis).toBe('1 of 2 milestones complete, weighted');
    expect(byMilestones.nextMilestone?.title).toBe('Import');
  });

  it('starts a folder blue and takes only a listed colour', async () => {
    const { client, project } = await withProject();
    expect(project.color).toBe('blue');
    expect((await client.updateProject(project.id, { color: 'green' })).project.color).toBe('green');
    expect((await client.getProject(project.id)).project.color).toBe('green');
    expect((await refusal(client.updateProject(project.id, { color: '#ff0000' as never }))).field).toBe('color');
    expect((await client.createProject({ name: 'Crew Board', key: 'CREW', color: 'pink' })).project.color).toBe('pink');
  });

  it('makes projects saved before folder colours existed blue', async () => {
    const { client, store, project } = await withProject();
    const key = `prodometer.workspace.v1.${(await client.listWorkspaces()).activeId}`;
    const saved = JSON.parse(store.getItem(key) ?? '{}') as { projects: Array<Record<string, unknown>> };
    expect(saved.projects).toHaveLength(1);
    for (const p of saved.projects) delete p.color;
    store.setItem(key, JSON.stringify(saved));
    const reopened = setup(store).client;
    expect((await reopened.getProject(project.id)).project.color).toBe('blue');
  });

  it('refuses a stale update', async () => {
    const { client, project } = await withProject();
    await client.updateProject(project.id, { description: 'first' }, project.version);
    expect((await refusal(client.updateProject(project.id, { description: 'second' }, project.version))).code).toBe('conflict');
  });

  it('deletes only after the name is typed, and removes everything inside', async () => {
    const { client, project } = await withProject();
    const task = await client.createTask({ projectId: project.id, title: 'Doomed' });
    await client.addComment(task.id, 'note');
    expect((await refusal(client.deleteProject(project.id, 'wrong'))).field).toBe('confirmName');
    await client.deleteProject(project.id, 'Parcel Atlas');
    expect(await client.listProjects({ includeArchived: true })).toEqual([]);
    expect(await client.listTasks({ includeArchivedProjects: true })).toEqual([]);
  });
});

describe('tasks', () => {
  it('get sequential display ids and keep their order', async () => {
    const { client, project } = await withProject();
    const a = await client.createTask({ projectId: project.id, title: 'A' });
    const b = await client.createTask({ projectId: project.id, title: 'B' });
    const c = await client.createTask({ projectId: project.id, title: 'C' });
    expect([a.displayId, b.displayId, c.displayId]).toEqual(['ATLAS-1', 'ATLAS-2', 'ATLAS-3']);
    expect((await client.listTasks()).map((t) => t.title)).toEqual(['A', 'B', 'C']);

    await client.moveTask(c.id, { status: 'backlog', belowTaskId: a.id });
    expect((await client.listTasks()).map((t) => t.title)).toEqual(['C', 'A', 'B']);
    await client.moveTask(c.id, { status: 'backlog', aboveTaskId: a.id, belowTaskId: b.id });
    expect((await client.listTasks()).map((t) => t.title)).toEqual(['A', 'C', 'B']);
    // A view that is out of date still lands the task directly below the named neighbour.
    const d = await client.createTask({ projectId: project.id, title: 'D' });
    await client.moveTask(d.id, { status: 'backlog', aboveTaskId: a.id, belowTaskId: b.id });
    expect((await client.listTasks()).map((t) => t.title)).toEqual(['A', 'D', 'C', 'B']);
    await client.deleteTask(d.id);

    await client.moveTask(a.id, { status: 'todo' });
    expect((await client.listTasks({ status: 'todo' })).map((t) => t.title)).toEqual(['A']);
  });

  it('keeps order across a restart', async () => {
    const first = await withProject();
    const a = await first.client.createTask({ projectId: first.project.id, title: 'A' });
    await first.client.createTask({ projectId: first.project.id, title: 'B' });
    await first.client.moveTask(a.id, { status: 'backlog' });
    const second = setup(first.store);
    expect((await second.client.listTasks()).map((t) => t.title)).toEqual(['B', 'A']);
  });

  it('can be blocked without leaving their column', async () => {
    const { client, project } = await withProject();
    const task = await client.createTask({ projectId: project.id, title: 'Feed auth', status: 'in_progress' });
    expect((await refusal(client.setTaskBlocked(task.id, '  '))).field).toBe('reason');
    const blocked = await client.setTaskBlocked(task.id, 'Waiting on service account');
    expect([blocked.status, blocked.isBlocked]).toEqual(['in_progress', true]);
    expect((await client.setTaskBlocked(task.id, null)).isBlocked).toBe(false);
  });

  it('counts open tasks due before today as overdue in the project summary', async () => {
    // START falls on 2026-12-09. Same cases as the_summary_counts_open_tasks_due_before_today in Rust.
    const { client, project } = await withProject();
    await client.createTask({ projectId: project.id, title: 'Yesterday', status: 'todo', dueDate: '2026-12-08' });
    const inReview = await client.createTask({ projectId: project.id, title: 'Last year', status: 'in_progress', dueDate: '2025-12-31' });
    await client.moveTask(inReview.id, { status: 'in_review' });
    await client.createTask({ projectId: project.id, title: 'Today', status: 'todo', dueDate: '2026-12-09' });
    const done = await client.createTask({ projectId: project.id, title: 'Done late', status: 'in_progress', dueDate: '2026-01-01' });
    await client.moveTask(done.id, { status: 'done' });
    await client.createTask({ projectId: project.id, title: 'No date', status: 'todo' });
    expect((await client.listProjects())[0]?.overdue).toBe(2);
  });

  it('records completion when moved to Done and clears it when reopened', async () => {
    const { client, project } = await withProject();
    const task = await client.createTask({ projectId: project.id, title: 'Finish' });
    expect((await client.moveTask(task.id, { status: 'done' })).completedAt).toBe(START);
    expect((await client.moveTask(task.id, { status: 'todo' })).completedAt).toBeNull();
  });

  it('refuse dependency cycles', async () => {
    const { client, project } = await withProject();
    const a = await client.createTask({ projectId: project.id, title: 'A' });
    const b = await client.createTask({ projectId: project.id, title: 'B' });
    const c = await client.createTask({ projectId: project.id, title: 'C' });
    await client.addDependency(b.id, a.id);
    await client.addDependency(c.id, b.id);
    expect((await refusal(client.addDependency(a.id, c.id))).code).toBe('invalid_input');
    expect((await refusal(client.addDependency(a.id, a.id))).code).toBe('invalid_input');
    expect((await client.getTask(c.id)).dependsOn.map((d) => d.displayId)).toEqual(['ATLAS-2']);
  });

  it('validate links', async () => {
    const { client, project } = await withProject();
    const task = await client.createTask({ projectId: project.id, title: 'Linked' });
    await client.linkCommit(task.id, '0123ABC', 'Fix snapping');
    expect((await refusal(client.linkCommit(task.id, '0123abc'))).code).toBe('conflict');
    expect((await refusal(client.linkCommit(task.id, 'not a sha'))).field).toBe('sha');
    expect((await refusal(client.linkPullRequest(task.id, 'javascript:alert(1)'))).field).toBe('url');
    await client.linkPullRequest(task.id, 'https://example.invalid/pull/7');
    expect((await client.getTask(task.id)).links.map((l) => l.kind)).toEqual(['commit', 'pull_request']);
  });
});

describe('agent task lifecycle', () => {
  async function withAgent() {
    const ctx = await withProject();
    const task = await ctx.client.createTask({ projectId: ctx.project.id, title: 'Boundary snapping', status: 'todo' });
    const session = ctx.client.dev.registerSession({ projectId: ctx.project.id, agentName: 'map-agent' });
    return { ...ctx, task, session };
  }

  it('lets exactly one session claim a task', async () => {
    const { client, project, task, session } = await withAgent();
    const rival = client.dev.registerSession({ projectId: project.id, agentName: 'rival-agent' });
    expect(client.dev.claimTask(task.id, session)).toBe(true);
    expect(client.dev.claimTask(task.id, rival)).toBe(false);
    const claimed = await client.getTask(task.id);
    expect(claimed.status).toBe('in_progress');
    expect(claimed.assignee).toEqual({ kind: 'agent', sessionId: session, agentName: 'map-agent' });
  });

  it('refuses claims on blocked and dependency-gated tasks', async () => {
    const { client, project, task, session } = await withAgent();
    await client.setTaskBlocked(task.id, 'Waiting');
    expect(client.dev.claimTask(task.id, session)).toBe(false);
    await client.setTaskBlocked(task.id, null);

    const prerequisite = await client.createTask({ projectId: project.id, title: 'First', status: 'todo' });
    await client.addDependency(task.id, prerequisite.id);
    expect(client.dev.claimTask(task.id, session)).toBe(false);
    await client.moveTask(prerequisite.id, { status: 'done' });
    expect(client.dev.claimTask(task.id, session)).toBe(true);
  });

  it('stops an agent at In Review; only the human completes the task', async () => {
    const { client, task, session } = await withAgent();
    client.dev.claimTask(task.id, session);
    client.dev.submitForReview(task.id, session, 'Snapping implemented; unit tests pass.');

    const inReview = await client.getTask(task.id);
    expect([inReview.status, inReview.reviewState, inReview.completedAt]).toEqual(['in_review', 'pending', null]);
    // The agent-side surface has no operation that completes a task.
    expect(Object.keys(client.dev)).not.toContain('completeTask');

    const inbox = await client.listNotifications();
    expect(inbox.map((n) => n.kind)).toContain('task_review');

    const done = await client.decideReview(task.id, 'approve', 'Looks right.');
    expect([done.status, done.reviewState, done.completedAt]).toEqual(['done', 'approved', START]);
    expect((await client.listNotifications()).map((n) => n.kind)).not.toContain('task_review');
  });

  it('sends work back with a note when changes are requested', async () => {
    const { client, task, session } = await withAgent();
    client.dev.claimTask(task.id, session);
    client.dev.submitForReview(task.id, session, 'Done.');
    expect((await refusal(client.decideReview(task.id, 'request_changes', ' '))).field).toBe('note');
    const back = await client.decideReview(task.id, 'request_changes', 'Handle self-intersecting parcels.');
    expect([back.status, back.reviewState, back.reviewNote]).toEqual(['in_progress', 'changes_requested', 'Handle self-intersecting parcels.']);
    expect(back.assignee?.kind).toBe('agent');
    expect((await refusal(client.decideReview(task.id, 'approve'))).code).toBe('invalid_state');
  });

  it('refuses a submission from a session that does not hold the task', async () => {
    const { client, project, task, session } = await withAgent();
    const rival = client.dev.registerSession({ projectId: project.id, agentName: 'rival-agent' });
    client.dev.claimTask(task.id, session);
    expect(() => client.dev.submitForReview(task.id, rival, 'Mine now')).toThrow(ProdometerError);
  });

  it('shows a quiet session as stale and lets the human recover its task', async () => {
    const { client, project, task, session, advance } = await withAgent();
    client.dev.claimTask(task.id, session);
    expect((await client.getProject(project.id)).activeAgents).toBe(1);

    advance(16 * 60 * 1000);
    const [stale] = await client.listAgentSessions(project.id);
    expect(stale?.state).toBe('stale');
    expect((await client.getProject(project.id)).activeAgents).toBe(0);
    expect((await client.listNotifications()).map((n) => n.kind)).toContain('stale_claim');

    const released = await client.releaseTask(task.id);
    expect(released.assignee).toBeNull();
    expect((await client.listNotifications()).map((n) => n.kind)).not.toContain('stale_claim');
  });

  it('lets the human take over an agent assignment', async () => {
    const { client, task, session } = await withAgent();
    client.dev.claimTask(task.id, session);
    expect((await client.assignTaskToMe(task.id)).assignee).toEqual({ kind: 'human' });
  });

  it('warns about overlapping declared scopes', async () => {
    const { client, project } = await withProject();
    const a = client.dev.registerSession({ projectId: project.id, agentName: 'map-agent', scopes: ['src/map'] });
    const b = client.dev.registerSession({ projectId: project.id, agentName: 'layers-agent', scopes: ['src/map/layers/**'] });
    client.dev.registerSession({ projectId: project.id, agentName: 'settings-agent', scopes: ['src/settings'] });
    const overlaps = await client.listScopeOverlaps(project.id);
    expect(overlaps).toHaveLength(1);
    expect([overlaps[0]!.firstSessionId, overlaps[0]!.secondSessionId].sort()).toEqual([a, b].sort());
    expect(overlaps[0]!.path).toBe('src/map/layers');
  });
});

describe('context approval', () => {
  async function withRecord() {
    const ctx = await withProject();
    const record = await ctx.client.createContextRecord({ projectId: ctx.project.id, category: 'persistent', title: 'Conventions', body: 'Use tabs.' });
    const session = ctx.client.dev.registerSession({ projectId: ctx.project.id, agentName: 'backend-agent' });
    return { ...ctx, record, session };
  }

  it('does not apply an agent proposal until the human approves it', async () => {
    const { client, project, record, session } = await withRecord();
    const id = client.dev.propose({ projectId: project.id, sessionId: session, target: { kind: 'record', recordId: record.id, title: record.title }, proposedContent: 'Use spaces.' });
    expect((await client.listContextRecords(project.id))[0]?.body).toBe('Use tabs.');
    expect((await client.listNotifications()).map((n) => n.kind)).toContain('context_approval');

    const approved = await client.decideProposal(id, 'approve');
    expect(approved.status).toBe('approved');
    const [after] = await client.listContextRecords(project.id);
    expect([after?.body, after?.version]).toEqual(['Use spaces.', 2]);
    expect((await client.listNotifications()).map((n) => n.kind)).not.toContain('context_approval');
    expect((await refusal(client.decideProposal(id, 'reject'))).code).toBe('invalid_state');
  });

  it('leaves the record untouched when a proposal is rejected', async () => {
    const { client, project, record, session } = await withRecord();
    const id = client.dev.propose({ projectId: project.id, sessionId: session, target: { kind: 'record', recordId: record.id, title: record.title }, proposedContent: 'Use spaces.' });
    await client.decideProposal(id, 'reject', { note: 'Tabs stay.' });
    expect((await client.listContextRecords(project.id))[0]?.body).toBe('Use tabs.');
  });

  it('detects a conflict instead of overwriting a record that changed meanwhile', async () => {
    const { client, project, record, session } = await withRecord();
    const id = client.dev.propose({ projectId: project.id, sessionId: session, target: { kind: 'record', recordId: record.id, title: record.title }, proposedContent: 'Use spaces.' });
    await client.updateContextRecord(record.id, { body: 'Use tabs. Line length 100.' }, record.version);

    const [pending] = await client.listProposals({ status: 'pending' });
    expect(pending?.hasConflict).toBe(true);
    expect([pending?.baseContent, pending?.currentContent]).toEqual(['Use tabs.', 'Use tabs. Line length 100.']);

    expect((await refusal(client.decideProposal(id, 'approve'))).code).toBe('conflict');
    expect((await client.listContextRecords(project.id))[0]?.body).toBe('Use tabs. Line length 100.');

    await client.decideProposal(id, 'approve', { editedContent: 'Use spaces. Line length 100.' });
    expect((await client.listContextRecords(project.id))[0]?.body).toBe('Use spaces. Line length 100.');
  });

  it('refuses a stale human edit and any edit to historical records', async () => {
    const { client, project, record } = await withRecord();
    await client.updateContextRecord(record.id, { body: 'v2' }, 1);
    expect((await refusal(client.updateContextRecord(record.id, { body: 'v3' }, 1))).code).toBe('conflict');
    const decision = await client.createContextRecord({ projectId: project.id, category: 'historical', title: 'Chose SQLite', body: 'Because it is local.' });
    expect((await refusal(client.updateContextRecord(decision.id, { body: 'rewritten' }, 1))).code).toBe('invalid_state');
  });

  it('says plainly that repository files cannot be changed from the browser preview', async () => {
    const { client, project, session } = await withRecord();
    const id = client.dev.propose({ projectId: project.id, sessionId: session, target: { kind: 'document', path: 'AGENTS.md' }, proposedContent: '# New', baseContent: '# Old' });
    expect((await refusal(client.decideProposal(id, 'approve'))).code).toBe('unavailable');
    expect((await client.capabilities()).repositoryFiles).toBe(false);
  });
});

describe('inbox and activity', () => {
  it('derives deadline and blocker items and resolves them when the cause goes away', async () => {
    const { client, project } = await withProject();
    const overdue = await client.createTask({ projectId: project.id, title: 'Late', dueDate: '2026-12-01' });
    const soon = await client.createTask({ projectId: project.id, title: 'Soon', dueDate: '2026-12-10' });
    await client.createTask({ projectId: project.id, title: 'Far', dueDate: '2027-03-01' });
    await client.setTaskBlocked(soon.id, 'Waiting');

    let inbox = await client.listNotifications();
    expect(inbox.map((n) => n.title)).toEqual([
      'Overdue: ATLAS-1 Late',
      'Blocked: ATLAS-2 Soon',
      'Due in 1 day: ATLAS-2 Soon',
    ]);

    await client.moveTask(overdue.id, { status: 'done' });
    await client.setTaskBlocked(soon.id, null);
    inbox = await client.listNotifications();
    expect(inbox.map((n) => n.title)).toEqual(['Due in 1 day: ATLAS-2 Soon']);
  });

  it('does not raise a dismissed item again', async () => {
    const { client, project } = await withProject();
    await client.createTask({ projectId: project.id, title: 'Late', dueDate: '2026-12-01' });
    const [item] = await client.listNotifications();
    await client.closeNotification(item!.id, 'dismissed');
    expect(await client.listNotifications()).toEqual([]);
    expect((await client.listNotifications({ includeClosed: true })).map((n) => n.state)).toEqual(['dismissed']);
  });

  it('turns a captured request into a task', async () => {
    const { client, project } = await withProject();
    const request = await client.createCommunication({ channel: 'in_person', counterpart: 'Supervisor', subject: 'Add county filter', isRequest: true });
    expect((await client.listNotifications()).map((n) => n.kind)).toEqual(['manual_request']);
    const task = await client.convertCommunicationToTask(request.id, { projectId: project.id, title: 'Add county filter' });
    const [after] = await client.listCommunications();
    expect([after?.status, after?.projectId, after?.taskIds]).toEqual(['converted', project.id, [task.id]]);
    expect(await client.listNotifications()).toEqual([]);
  });

  it('records who did what and pages through it', async () => {
    const { client, project, advance } = await withProject();
    const session = client.dev.registerSession({ projectId: project.id, agentName: 'map-agent' });
    for (let i = 0; i < 5; i++) {
      advance(1000);
      const task = await client.createTask({ projectId: project.id, title: `Task ${i}`, status: 'todo' });
      if (i === 0) client.dev.claimTask(task.id, session);
    }
    const first = await client.listActivity({}, null, 3);
    expect(first.items).toHaveLength(3);
    expect(first.items[0]!.description).toBe('Created ATLAS-5: Task 4');
    const second = await client.listActivity({}, first.nextCursor, 3);
    expect(second.items).toHaveLength(3);
    const all = [...first.items, ...second.items, ...(await client.listActivity({}, second.nextCursor, 3)).items];
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length);

    const byAgent = await client.listActivity({ source: 'agent' });
    expect(byAgent.items.map((e) => e.eventType).sort()).toEqual(['agent.registered', 'task.claimed']);
    expect(byAgent.items.every((e) => e.actorLabel === 'map-agent')).toBe(true);
    expect((await client.listActivity({ eventTypePrefix: 'project.' })).items).toHaveLength(1);
  });
});

describe('business value', () => {
  it('requires evidence before a figure counts as verified', async () => {
    const { client, project } = await withProject();
    const entry = await client.createValueEntry({ projectId: project.id, category: 'savings', certainty: 'projected', label: 'Licence avoided', amountMinor: 1_200_000 });
    expect((await refusal(client.updateValueEntry(entry.id, { certainty: 'verified' }))).field).toBe('evidence');
    await client.updateValueEntry(entry.id, { certainty: 'verified', evidence: 'Invoice comparison signed off' });
    const summary = await client.getValueSummary({ projectId: project.id, start: '2026-01-01', end: '2026-12-31' });
    expect(summary.byCurrency.USD?.verifiedBenefit).toBe(1_200_000);
    expect(summary.byCurrency.USD?.projectedBenefit).toBe(0);
  });

  it('never counts a vendor quote as a saving', async () => {
    const { client, project } = await withProject();
    await client.createValueEntry({ projectId: project.id, category: 'vendor_quote', certainty: 'projected', label: 'Vendor quote', amountMinor: 25_000_000 });
    const usd = (await client.getValueSummary({ start: '2026-01-01', end: '2026-12-31' })).byCurrency.USD!;
    expect([usd.vendorReference, usd.projectedBenefit, usd.verifiedBenefit]).toEqual([25_000_000, 0, 0]);
  });

  it('validates entries', async () => {
    const { client, project } = await withProject();
    const base = { projectId: project.id, certainty: 'projected' as const, label: 'x' };
    expect((await refusal(client.createValueEntry({ ...base, category: 'savings' }))).field).toBe('amountMinor');
    expect((await refusal(client.createValueEntry({ ...base, category: 'savings', amountMinor: -1 }))).field).toBe('amountMinor');
    expect((await refusal(client.createValueEntry({ ...base, category: 'hours_saved' }))).field).toBe('hoursHundredths');
    expect((await refusal(client.createValueEntry({ ...base, category: 'savings', amountMinor: 1, currency: 'dollars' }))).field).toBe('currency');
    expect((await refusal(client.createValueEntry({ ...base, category: 'savings', amountMinor: 1, periodStart: '2027-01-01', periodEnd: '2026-01-01' }))).field).toBe('periodEnd');
    await client.createValueEntry({ ...base, category: 'operational_improvement' });
  });
});

describe('overview', () => {
  it('gathers what needs attention, with reasons, and hides archived projects', async () => {
    const { client, project } = await withProject();
    const urgent = await client.createTask({ projectId: project.id, title: 'Validation report', priority: 'urgent', dueDate: '2026-12-12' });
    await client.createTask({ projectId: project.id, title: 'Quiet task' });
    const session = client.dev.registerSession({ projectId: project.id, agentName: 'map-agent' });
    const review = await client.createTask({ projectId: project.id, title: 'Snapping', status: 'todo' });
    client.dev.claimTask(review.id, session);
    client.dev.submitForReview(review.id, session, 'Ready.');

    const overview = await client.getOverview();
    expect(overview.priorities.map((p) => p.task.title)).toEqual(['Validation report', 'Snapping']);
    expect(overview.priorities[0]!.reasons).toEqual([{ kind: 'urgent' }, { kind: 'due_soon', days: 3 }]);
    expect(overview.priorities.find((p) => p.task.id === urgent.id)?.score).toBe(35 + 19);
    expect(overview.agents.map((a) => [a.agentName, a.state])).toEqual([['map-agent', 'awaiting_review']]);
    expect(overview.projects[0]).toMatchObject({ openTasks: 3, inReview: 1, activeAgents: 1 });
    expect(overview.openNotificationCount).toBe(2);

    await client.updateProject(project.id, { status: 'archived' });
    const after = await client.getOverview();
    expect([after.projects, after.priorities, after.agents, after.notifications]).toEqual([[], [], [], []]);
  });
});

// The same cases as crates/prodometer-core/src/service/tests_report.rs.
describe('progress report', () => {
  const HOUR = 3_600_000;
  const range = (from: number, to: number, projectId: string | null) => ({ start: '2026-12-01', end: '2026-12-07', from, to, projectId });

  it('lists what the person completed, by repository', async () => {
    const { client, project, advance } = await withProject();
    const repo = await client.addRepository(project.id, { name: 'atlas-web', remoteUrl: 'https://example.com/atlas/atlas-web.git' });
    const inRepo = await client.createTask({ projectId: project.id, title: 'Badge reader screen', repositoryId: repo.id });
    const loose = await client.createTask({ projectId: project.id, title: 'Write the hand-over note' });
    const reopened = await client.createTask({ projectId: project.id, title: 'Fix the export' });
    const deleted = await client.createTask({ projectId: project.id, title: 'Throwaway' });
    const before = await client.createTask({ projectId: project.id, title: 'Done before the range' });
    await client.moveTask(before.id, { status: 'done' });

    const from = advance(HOUR);
    await client.linkCommit(inRepo.id, 'abc1234', 'Add the screen');
    for (const task of [inRepo, loose, reopened, deleted]) {
      await client.moveTask(task.id, { status: 'done' });
      advance(1_000);
    }
    await client.moveTask(reopened.id, { status: 'todo' });
    await client.deleteTask(deleted.id);

    const report = await client.progressReport(range(from, from + 30 * 24 * HOUR, project.id));
    expect(report.to).toBe(from + 4_000);
    expect(report.start).toBe('2026-12-01');
    expect(report.tasksCompleted).toBe(3);
    expect(report.repositoriesWithWork).toBe(1);
    const [only] = report.projects;
    expect(only?.repositories.map((r) => r.name)).toEqual(['atlas-web', null]);
    expect(only?.repositories[0]?.tasks.map((t) => [t.title, t.links.length])).toEqual([['Badge reader screen', 1]]);
    expect(only?.repositories[1]?.tasks.map((t) => [t.title, t.reopened])).toEqual([
      ['Write the hand-over note', false],
      ['Fix the export', true],
    ]);
    expect(only?.otherWork.find((c) => c.kind === 'tasks_created')).toBeUndefined();
  });

  it('counts milestones and other work, and leaves agents out', async () => {
    const { client, project, advance } = await withProject();
    const from = advance(0);
    const milestone = await client.addMilestone(project.id, { title: 'Pilot' });
    await client.setMilestoneCompleted(milestone.id, true);
    const kept = await client.createTask({ projectId: project.id, title: 'Kept' });
    const removed = await client.createTask({ projectId: project.id, title: 'Removed' });
    await client.deleteTask(removed.id);
    const session = client.dev.registerSession({ projectId: project.id, agentName: 'builder' });
    client.dev.claimTask(kept.id, session);
    const to = advance(1_000);

    const report = await client.progressReport(range(from, to, project.id));
    const [only] = report.projects;
    expect(only?.milestones.map((m) => m.title)).toEqual(['Pilot']);
    expect(report.milestonesCompleted).toBe(1);
    expect(only?.otherWork).toEqual([{ kind: 'tasks_created', count: 1 }]);
  });

  it('on every project, skips empty ones and keeps archived ones', async () => {
    const { client, advance } = setup();
    const busy = (await client.createProject({ name: 'Project ATLAS', key: 'ATLAS' })).project;
    const archived = (await client.createProject({ name: 'Project BORA', key: 'BORA' })).project;
    const quiet = (await client.createProject({ name: 'Project CIRRUS', key: 'CIRRUS' })).project;
    const from = advance(HOUR);
    for (const p of [busy, archived]) {
      const task = await client.createTask({ projectId: p.id, title: 'Something' });
      await client.moveTask(task.id, { status: 'done' });
    }
    await client.updateProject(archived.id, { status: 'archived' });

    const report = await client.progressReport(range(from, advance(0), null));
    expect(report.projects.map((p) => p.id)).toEqual([busy.id, archived.id]);
    expect(report.projects.map((p) => p.id)).not.toContain(quiet.id);
    expect(report.tasksCompleted).toBe(2);
  });

  it('refuses bad ranges and unknown projects', async () => {
    const { client } = setup();
    const now = START;
    const backwards = await refusal(client.progressReport({ ...range(now, now, null), end: '2026-11-30' }));
    expect([backwards.code, backwards.field]).toEqual(['invalid_input', 'end']);
    expect((await refusal(client.progressReport(range(now + 1, now + 2, null)))).field).toBe('start');
    expect((await refusal(client.progressReport(range(now, now, 'nope')))).code).toBe('not_found');
  });
});
