// Interface tests. They drive the real screens against the in-browser stand-in, so each
// one covers a whole path: what the person does, what the backend decides, what is shown.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryClient } from '../services/memory/memoryClient';
import { loadSample } from '../services/memory/sample';
import { App } from './App';
import { ClientProvider } from './client';

const MINUTE = 60_000;

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

function renderApp(client: MemoryClient, hash = '#/') {
  window.location.hash = hash;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ClientProvider client={client}>
        <App />
      </ClientProvider>
    </QueryClientProvider>,
  );
}

async function withProject() {
  const client = new MemoryClient();
  const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
  return { client, project };
}

describe('first run', () => {
  it('says the workspace is empty and creates a project from the prompt', async () => {
    const user = userEvent.setup();
    const client = new MemoryClient();
    renderApp(client);

    await screen.findByText('This workspace has no projects yet');
    expect(screen.getByRole('note').textContent).toContain('Browser preview');

    await user.click(screen.getByRole('button', { name: 'New project' }));
    await user.type(screen.getByLabelText('Name'), 'Parcel Atlas');
    expect((screen.getByLabelText(/^Key/) as HTMLInputElement).value).toBe('PA');
    await user.click(screen.getByRole('button', { name: 'Create project' }));

    await screen.findByRole('heading', { name: 'Parcel Atlas' });
    expect((await client.listProjects()).map((p) => p.project.key)).toEqual(['PA']);
  });

  it('shows the reason when a project cannot be created', async () => {
    const user = userEvent.setup();
    const { client } = await withProject();
    renderApp(client, '#/projects');

    await user.click(await screen.findByRole('button', { name: 'New project' }));
    await user.type(screen.getByLabelText('Name'), 'Another');
    const key = screen.getByLabelText(/^Key/);
    await user.clear(key);
    await user.type(key, 'atlas');
    await user.click(screen.getByRole('button', { name: 'Create project' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/ATLAS/);
    expect(await client.listProjects()).toHaveLength(1);
  });
});

describe('board', () => {
  it('moves a card with the Move menu, without dragging', async () => {
    const user = userEvent.setup();
    const { client, project } = await withProject();
    const task = await client.createTask({ projectId: project.id, title: 'Boundary snapping' });
    renderApp(client, '#/tasks');

    await user.click(await screen.findByLabelText('Move ATLAS-1'));
    await user.click(screen.getByRole('option', { name: 'To In Progress' }));

    await waitFor(() => expect(within(screen.getByRole('region', { name: 'In Progress, 1 task' })).getByText('Boundary snapping')).toBeTruthy());
    expect(screen.getByRole('region', { name: 'Backlog, 0 tasks' })).toBeTruthy();
    expect((await client.getTask(task.id)).status).toBe('in_progress');
  });

  it('reorders within a column and filters by text', async () => {
    const user = userEvent.setup();
    const { client, project } = await withProject();
    await client.createTask({ projectId: project.id, title: 'First' });
    await client.createTask({ projectId: project.id, title: 'Second' });
    renderApp(client, `#/projects/${project.id}/tasks`);

    await user.click(await screen.findByLabelText('Move ATLAS-2'));
    await user.click(screen.getByRole('option', { name: 'Up one' }));
    await waitFor(async () => expect((await client.listTasks()).map((t) => t.title)).toEqual(['Second', 'First']));

    await user.type(screen.getByLabelText('Find a task'), 'first');
    await waitFor(() => expect(screen.queryByText('Second')).toBeNull());
    expect(screen.getByText('Showing 1 of 2')).toBeTruthy();
  });

  it('keeps a blocked task in its column and marks it', async () => {
    const { client, project } = await withProject();
    const task = await client.createTask({ projectId: project.id, title: 'Feed authentication', status: 'in_progress' });
    await client.setTaskBlocked(task.id, 'Waiting on a service account');
    renderApp(client, '#/tasks');

    const column = await screen.findByRole('region', { name: 'In Progress, 1 task' });
    expect(within(column).getByText('Blocked')).toBeTruthy();
  });
});

describe('overview', () => {
  it('shows the three open tasks due soonest as board cards that open and move', async () => {
    const user = userEvent.setup();
    const { client, project } = await withProject();
    await client.createTask({ projectId: project.id, title: 'No date' });
    await client.createTask({ projectId: project.id, title: 'Due fourth', dueDate: '2031-04-04' });
    await client.createTask({ projectId: project.id, title: 'Due second', dueDate: '2031-02-02' });
    await client.createTask({ projectId: project.id, title: 'Due first', dueDate: '2031-01-01' });
    await client.createTask({ projectId: project.id, title: 'Due third', dueDate: '2031-03-03' });
    renderApp(client);

    const widget = await screen.findByRole('region', { name: 'Due soonest' });
    await waitFor(() => expect(within(widget).getAllByRole('button', { name: /^Due/ }).map((b) => b.textContent)).toEqual(['Due first', 'Due second', 'Due third']));

    await user.click(within(widget).getByLabelText('Move ATLAS-4'));
    expect(screen.queryByRole('option', { name: 'Up one' })).toBeNull();
    await user.click(screen.getByRole('option', { name: 'To In Progress' }));
    await waitFor(async () => expect((await client.listTasks()).find((t) => t.title === 'Due first')?.status).toBe('in_progress'));

    await user.click(within(widget).getByRole('button', { name: 'Due second' }));
    await screen.findByRole('dialog');
  });
});

describe('review', () => {
  async function submitted() {
    const { client, project } = await withProject();
    const task = await client.createTask({ projectId: project.id, title: 'Boundary snapping', status: 'todo' });
    const session = client.dev.registerSession({ projectId: project.id, agentName: 'map-agent' });
    client.dev.claimTask(task.id, session);
    client.dev.submitForReview(task.id, session, 'Snapping implemented; tests pass.');
    return { client, task };
  }

  it('shows what the agent submitted and lets only the human complete it', async () => {
    const user = userEvent.setup();
    const { client, task } = await submitted();
    renderApp(client, `#/tasks?task=${task.id}`);

    await screen.findByText('Waiting for your review');
    expect(screen.getByText('Snapping implemented; tests pass.')).toBeTruthy();
    expect((await client.getTask(task.id)).status).toBe('in_review');

    await user.click(screen.getByRole('button', { name: 'Approve and mark Done' }));
    await waitFor(async () => expect((await client.getTask(task.id)).status).toBe('done'));
    await waitFor(() => expect(screen.queryByText('Waiting for your review')).toBeNull());
  });

  it('requires a note to send work back, then returns it to In Progress', async () => {
    const user = userEvent.setup();
    const { client, task } = await submitted();
    renderApp(client, `#/tasks?task=${task.id}`);

    await user.click(await screen.findByRole('button', { name: 'Request changes' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Say what needs to change.');
    expect((await client.getTask(task.id)).status).toBe('in_review');

    await user.type(screen.getByLabelText(/^Note/), 'Handle self-intersecting parcels.');
    await user.click(screen.getByRole('button', { name: 'Request changes' }));
    await screen.findByText('You asked for changes');
    expect((await client.getTask(task.id)).status).toBe('in_progress');
  });
});

describe('context approval', () => {
  async function proposed() {
    const { client, project } = await withProject();
    const record = await client.createContextRecord({ projectId: project.id, category: 'persistent', title: 'Conventions', body: 'Use tabs.' });
    const session = client.dev.registerSession({ projectId: project.id, agentName: 'backend-agent' });
    client.dev.propose({ projectId: project.id, sessionId: session, target: { kind: 'record', recordId: record.id, title: record.title }, proposedContent: 'Use tabs.\nLine length 100.' });
    return { client, project, record };
  }

  it('shows the difference and applies it only on approval', async () => {
    const user = userEvent.setup();
    const { client, project } = await proposed();
    renderApp(client, `#/projects/${project.id}/context`);

    await screen.findByText('1 line added');
    expect((await client.listContextRecords(project.id))[0]?.body).toBe('Use tabs.');

    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(async () => expect((await client.listContextRecords(project.id))[0]?.body).toBe('Use tabs.\nLine length 100.'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull());
  });

  it('will not approve over a record that changed meanwhile', async () => {
    const { client, project, record } = await proposed();
    await client.updateContextRecord(record.id, { body: 'Use spaces.' }, record.version);
    renderApp(client, `#/projects/${project.id}/context`);

    expect((await screen.findByRole('alert')).textContent).toMatch(/changed after this was proposed/);
    expect((screen.getByRole('button', { name: 'Approve edited text' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Reject' })).toBeTruthy();
  });
});

describe('agents', () => {
  it('shows a session that has gone quiet as stale, with when it last reported', async () => {
    let offset = 20 * MINUTE;
    const client = new MemoryClient({ now: () => Date.now() - offset });
    const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
    const task = await client.createTask({ projectId: project.id, title: 'Layer defaults', status: 'todo' });
    const session = client.dev.registerSession({ projectId: project.id, agentName: 'settings-agent' });
    client.dev.claimTask(task.id, session);
    offset = 0;
    renderApp(client, `#/projects/${project.id}/agents`);

    const row = (await screen.findByText('settings-agent')).closest('li');
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText('Stale')).toBeTruthy();
    expect(within(row as HTMLElement).queryByText('Working')).toBeNull();
    expect((row as HTMLElement).textContent).toContain('last reported 20 min ago');
  });
});

describe('workspaces', () => {
  it('shows nothing from one workspace in another', async () => {
    const user = userEvent.setup();
    const { client } = await withProject();
    await client.createWorkspace('Personal projects');
    renderApp(client, '#/projects');

    await screen.findByRole('cell', { name: /Parcel Atlas/ });
    await user.click(screen.getByLabelText('Workspace'));
    await user.click(screen.getByRole('option', { name: 'Personal projects' }));

    await screen.findByText('This workspace has no projects yet');
    expect(screen.queryByText('Parcel Atlas')).toBeNull();
  });
});

describe('sample workspace', () => {
  it('builds and renders every top-level page without a refusal', async () => {
    const client = new MemoryClient();
    await loadSample(client, { setOffset: () => undefined });
    for (const hash of ['#/', '#/projects', '#/tasks', '#/activity', '#/inbox', '#/settings']) {
      renderApp(client, hash);
      await screen.findByRole('heading', { level: 1 });
      await waitFor(() => expect(screen.queryByText(/^Loading/)).toBeNull());
      expect(screen.queryAllByRole('alert')).toEqual([]);
      cleanup();
    }
  });
});
