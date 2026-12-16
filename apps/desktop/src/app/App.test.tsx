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
import { forgetOrders } from './sidebarOrder';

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

    await user.click(within(screen.getByRole('main')).getByRole('button', { name: 'New project' }));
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

    await user.click(await within(screen.getByRole('main')).findByRole('button', { name: 'New project' }));
    await user.type(screen.getByLabelText('Name'), 'Another');
    const key = screen.getByLabelText(/^Key/);
    await user.clear(key);
    await user.type(key, 'atlas');
    await user.click(screen.getByRole('button', { name: 'Create project' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/ATLAS/);
    expect(await client.listProjects()).toHaveLength(1);
  });
});

describe('sidebar projects', () => {
  const projectsList = (sidebar: HTMLElement) => within(sidebar).queryByRole('list', { name: 'Projects' });
  const goTo = async (hash: string) => {
    window.location.hash = hash;
    await waitFor(() => expect(window.location.hash).toBe(hash));
  };

  it('opens the list first, then goes to the Projects page, and folds it away there', async () => {
    const user = userEvent.setup();
    const { client } = await withProject();
    renderApp(client, '#/tasks');

    const sidebar = screen.getByRole('navigation', { name: 'Primary' });
    const projects = within(sidebar).getByRole('button', { name: 'Projects' });
    await within(sidebar).findByRole('list', { name: 'Projects' });

    // Open: the click goes to the Projects page and leaves the list open.
    await user.click(projects);
    await waitFor(() => expect(window.location.hash).toBe('#/projects'));
    expect(projects.getAttribute('aria-current')).toBe('page');
    expect(projects.getAttribute('aria-expanded')).toBe('true');

    // On the Projects page, the click folds the list away.
    await user.click(projects);
    expect(projects.getAttribute('aria-expanded')).toBe('false');
    expect(projectsList(sidebar)).toBeNull();

    // Closed: the click opens the list and stays where it is.
    await goTo('#/tasks');
    await user.click(projects);
    expect(projects.getAttribute('aria-expanded')).toBe('true');
    expect(projectsList(sidebar)).toBeTruthy();
    expect(window.location.hash).toBe('#/tasks');
  });

  it('goes to the Projects page on Shift-click, open or closed, without folding', async () => {
    const user = userEvent.setup();
    const { client } = await withProject();
    renderApp(client, '#/projects');

    const sidebar = screen.getByRole('navigation', { name: 'Primary' });
    const projects = within(sidebar).getByRole('button', { name: 'Projects' });
    await within(sidebar).findByRole('list', { name: 'Projects' });
    await user.click(projects);
    expect(projects.getAttribute('aria-expanded')).toBe('false');

    await goTo('#/tasks');
    await user.keyboard('{Shift>}');
    await user.click(projects);
    await user.keyboard('{/Shift}');
    await waitFor(() => expect(window.location.hash).toBe('#/projects'));
    expect(projects.getAttribute('aria-expanded')).toBe('false');

    await user.click(projects);
    expect(projects.getAttribute('aria-expanded')).toBe('true');
    await goTo('#/tasks');
    await user.keyboard('{Shift>}');
    await user.click(projects);
    await user.keyboard('{/Shift}');
    await waitFor(() => expect(window.location.hash).toBe('#/projects'));
    expect(projects.getAttribute('aria-expanded')).toBe('true');
  });

  it('moves a project or a page with Alt+arrow keys and keeps the order', async () => {
    const user = userEvent.setup();
    const { client } = await withProject();
    await client.createProject({ name: 'Zoning Review', key: 'ZONE' });
    window.localStorage.clear();
    forgetOrders();
    renderApp(client, '#/tasks');

    const sidebar = screen.getByRole('navigation', { name: 'Primary' });
    const list = await within(sidebar).findByRole('list', { name: 'Projects' });
    const names = () => within(list).getAllByRole('link').map((a) => a.textContent);
    expect(names()).toEqual(['Parcel Atlas', 'Zoning Review']);

    within(list).getByRole('link', { name: 'Parcel Atlas' }).focus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(names()).toEqual(['Zoning Review', 'Parcel Atlas']);
    // The moved item keeps focus, so it can be moved again, and staying put is not a navigation.
    expect(document.activeElement?.textContent).toBe('Parcel Atlas');
    expect(window.location.hash).toBe('#/tasks');
    expect(screen.getByText('Parcel Atlas moved to place 2 of 2.')).toBeTruthy();

    // Pages move the same way; Settings stays at the foot.
    const pages = () => [...sidebar.querySelectorAll(':scope > ul.nav:not(.sidebar-foot) > li > a, :scope > ul.nav:not(.sidebar-foot) > li > .nav-parent > button.nav-item')].map((el) => el.textContent);
    expect(pages()).toEqual(['Overview', 'Projects', 'Tasks', 'Activity', 'Inbox']);
    within(sidebar).getByRole('link', { name: 'Inbox' }).focus();
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(pages()).toEqual(['Overview', 'Projects', 'Tasks', 'Inbox', 'Activity']);

    // A fresh window reads the same order back.
    cleanup();
    forgetOrders();
    renderApp(client, '#/tasks');
    const again = await within(screen.getByRole('navigation', { name: 'Primary' })).findByRole('list', { name: 'Projects' });
    await waitFor(() => expect(within(again).getAllByRole('link').map((a) => a.textContent)).toEqual(['Zoning Review', 'Parcel Atlas']));
    window.localStorage.clear();
    forgetOrders();
  });

  it('starts a new project from the plus', async () => {
    const user = userEvent.setup();
    const { client } = await withProject();
    renderApp(client);

    const sidebar = screen.getByRole('navigation', { name: 'Primary' });
    await user.click(within(sidebar).getByRole('button', { name: 'New project' }));
    expect(await screen.findByRole('dialog', { name: 'New project' })).toBeTruthy();
  });
});

describe('board', () => {
  it('has no Move menu on its cards', async () => {
    const { client, project } = await withProject();
    await client.createTask({ projectId: project.id, title: 'Boundary snapping' });
    renderApp(client, '#/tasks');

    await screen.findByText('Boundary snapping');
    expect(screen.queryByLabelText('Move ATLAS-1')).toBeNull();
  });

  it("moves a card to another column from its popup, without dragging", async () => {
    const user = userEvent.setup();
    const { client, project } = await withProject();
    const task = await client.createTask({ projectId: project.id, title: 'Boundary snapping' });
    renderApp(client, '#/tasks');

    await user.click(await screen.findByRole('button', { name: 'Boundary snapping' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('combobox', { name: 'Column' }));
    await user.click(screen.getByRole('option', { name: 'In Progress' }));

    await waitFor(async () => expect((await client.getTask(task.id)).status).toBe('in_progress'));
  });

  it('reorders within a column from the popup and filters by text', async () => {
    const user = userEvent.setup();
    const { client, project } = await withProject();
    await client.createTask({ projectId: project.id, title: 'First' });
    await client.createTask({ projectId: project.id, title: 'Second' });
    renderApp(client, `#/projects/${project.id}/tasks`);

    await user.click(await screen.findByRole('button', { name: 'Second' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Place in column: 2 of 2');
    expect((within(dialog).getByRole('button', { name: 'Move down' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(within(dialog).getByRole('button', { name: 'Move up' }));
    await waitFor(async () => expect((await client.listTasks()).map((t) => t.title)).toEqual(['Second', 'First']));
    await within(dialog).findByText('Place in column: 1 of 2');
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));

    await user.type(screen.getByLabelText('Find a task'), 'first');
    await waitFor(() => expect(screen.queryByText('Second')).toBeNull());
    // Each number is its own element (it rolls when it changes), so match the whole line.
    expect(screen.getByText((_, element) => element?.classList.contains('faint') === true && element.textContent === 'Showing 1 of 2')).toBeTruthy();
  });

  it('deletes a task from its popup after confirming', async () => {
    const user = userEvent.setup();
    const { client, project } = await withProject();
    await client.createTask({ projectId: project.id, title: 'Boundary snapping' });
    renderApp(client, '#/tasks');

    await user.click(await screen.findByRole('button', { name: 'Boundary snapping' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: 'Delete task' }));
    expect(within(dialog).getByText(/This cannot be undone/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(async () => expect(await client.listTasks()).toEqual([]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it("adds a card from a column's plus, with that column chosen", async () => {
    const user = userEvent.setup();
    const { client, project } = await withProject();
    await client.createTask({ projectId: project.id, title: 'Existing' });
    renderApp(client, '#/tasks');

    // Columns a task cannot be created in have no plus.
    const review = await screen.findByRole('region', { name: 'In Review, 0 tasks' });
    expect(within(review).queryByRole('button', { name: /New task in/ })).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Done, 0 tasks' })).queryByRole('button', { name: /New task in/ })).toBeNull();

    await user.click(within(screen.getByRole('region', { name: 'In Progress, 0 tasks' })).getByRole('button', { name: 'New task in In Progress' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('combobox', { name: 'Column' }).textContent).toContain('In Progress');
    await user.type(within(dialog).getByLabelText('Title'), 'Boundary snapping');
    await user.click(within(dialog).getByRole('button', { name: 'Create task' }));

    await waitFor(async () => expect((await client.listTasks()).map((t) => [t.title, t.status])).toEqual([['Existing', 'backlog'], ['Boundary snapping', 'in_progress']]));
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
  it('shows the three open tasks due soonest as board cards that open', async () => {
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

    expect(within(widget).queryByLabelText('Move ATLAS-4')).toBeNull();
    await user.click(within(widget).getByRole('button', { name: 'Due second' }));
    await screen.findByRole('dialog');
  });
});

describe('project overview', () => {
  it('shows only this project’s actionable review items and opens the submitted task', async () => {
    const user = userEvent.setup();
    const { client, project } = await withProject();
    const another = (await client.createProject({ name: 'Route Planner', key: 'ROUTE' })).project;
    const task = await client.createTask({ projectId: project.id, title: 'Check parcel boundaries', status: 'todo' });
    const session = client.dev.registerSession({ projectId: project.id, agentName: 'Map agent' });
    client.dev.claimTask(task.id, session);
    client.dev.submitForReview(task.id, session, 'Ready for review.');
    await client.createTask({ projectId: project.id, title: 'Overdue mapping check', dueDate: '2000-01-01' });
    const otherTask = await client.createTask({ projectId: another.id, title: 'Review the route', status: 'todo' });
    const otherSession = client.dev.registerSession({ projectId: another.id, agentName: 'Route agent' });
    client.dev.claimTask(otherTask.id, otherSession);
    client.dev.submitForReview(otherTask.id, otherSession, 'Ready for review.');
    renderApp(client, `#/projects/${project.id}`);

    const queue = (await screen.findByRole('heading', { name: 'Needs your review' })).closest('section')!;
    expect(within(queue).getByText('Ready for review.', { exact: false })).toBeTruthy();
    expect(within(queue).getAllByRole('listitem')).toHaveLength(1);
    await user.click(within(queue).getByRole('link', { name: /Review .*Check parcel boundaries/ }));
    expect((await screen.findByRole('dialog')).textContent).toContain('Check parcel boundaries');
  });

  it('keeps cost figures on Metrics when the comparison is absent from Overview', async () => {
    const user = userEvent.setup();
    const { client, project } = await withProject();
    const year = new Date().getFullYear();
    await client.createValueEntry({ projectId: project.id, category: 'implementation_cost', certainty: 'verified', label: 'Build', amountMinor: 2_000_000, periodStart: `${year}-01-01`, evidence: 'Timesheets.' });
    renderApp(client, `#/projects/${project.id}`);

    await screen.findByRole('heading', { name: 'Progress' });
    expect(screen.queryByRole('heading', { name: 'Needs your review' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Cost against alternative' })).toBeNull();
    await user.click(within(screen.getByRole('navigation', { name: 'Project sections' })).getByRole('link', { name: 'Metrics' }));
    const totals = (await screen.findByRole('heading', { name: 'Totals for the period' })).closest('section')!;
    expect(await within(totals).findByText('$20,000')).toBeTruthy();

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
    expect((await screen.findByRole('alert')).textContent).toBe('Say what needs to change, here or on the lines that need it.');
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

describe('status dots', () => {
  it('shows a blocked task as a numbered circle on the project card and in the sidebar', async () => {
    const { client, project } = await withProject();
    const task = await client.createTask({ projectId: project.id, title: 'Feed auth', status: 'in_progress' });
    await client.setTaskBlocked(task.id, 'Waiting on access');
    renderApp(client, '#/projects');

    const link = await within(screen.getByRole('main')).findByRole('link', { name: 'Parcel Atlas' });
    const card = link.closest<HTMLElement>('.project-card')!;
    expect(within(card).getByTitle('1 blocked task').textContent).toContain('1');
    expect(within(card).queryByText('1 blocked')).toBeNull();

    const sidebar = within(screen.getByRole('navigation', { name: 'Primary' }));
    const row = await sidebar.findByRole('link', { name: /^Parcel Atlas.*1 blocked task$/ });
    expect(row.querySelector('.status-dot-blocked')).not.toBeNull();
  });
});

describe('folder colour', () => {
  it('is picked from the folder on a project card, which is not the link to the project', async () => {
    const user = userEvent.setup();
    const { client, project } = await withProject();
    renderApp(client, '#/projects');

    const main = within(screen.getByRole('main'));
    const link = await main.findByRole('link', { name: 'Parcel Atlas' });
    expect(link.getAttribute('href')).toContain(`/projects/${project.id}`);
    const folder = main.getByRole('combobox', { name: 'Folder color for Parcel Atlas' });
    expect(link.contains(folder)).toBe(false);

    await user.click(folder);
    expect(window.location.hash).toBe('#/projects');
    await user.click(screen.getByRole('option', { name: 'Teal' }));

    await waitFor(async () => expect((await client.getProject(project.id)).project.color).toBe('teal'));
    expect(folder.querySelector('svg')?.style.getPropertyValue('--folder-color')).toBe('var(--project-color-teal)');
    expect(window.location.hash).toBe('#/projects');
  });

  it('is picked from the keyboard at the top of the project Overview', async () => {
    const user = userEvent.setup();
    const { client, project } = await withProject();
    renderApp(client, `#/projects/${project.id}`);

    const folder = await screen.findByRole('combobox', { name: 'Folder color for Parcel Atlas' });
    folder.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('option', { name: 'Blue' }).getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{ArrowRight}{ArrowRight}{Enter}');

    await waitFor(async () => expect((await client.getProject(project.id)).project.color).toBe('green'));
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('starts a new project on a random colour no project has, and picks another from the folder in the dialog', async () => {
    const user = userEvent.setup();
    const { client } = await withProject(); // Parcel Atlas is blue
    await client.createProject({ name: 'Grid Survey', key: 'GRID', color: 'teal' });
    renderApp(client, '#/projects');
    // The dialog reads the same project list as the sidebar, so once the sidebar shows both
    // projects the dialog has them from the start.
    await within(screen.getByRole('navigation', { name: 'Primary' })).findByText('Grid Survey');
    await user.click(within(screen.getByRole('main')).getByRole('button', { name: 'New project' }));

    const dialog = within(await screen.findByRole('dialog', { name: 'New project' }));
    const folder = dialog.getByRole('combobox', { name: 'Folder color for the new project' });
    // A colour neither project has, which holds still while the name is typed.
    const first = folder.textContent;
    expect(['Blue', 'Teal']).not.toContain(first);
    await user.type(dialog.getByLabelText('Name'), 'Route Planner');
    expect(dialog.getByRole('combobox', { name: 'Folder color for Route Planner' }).textContent).toBe(first);

    await user.click(dialog.getByRole('combobox', { name: 'Folder color for Route Planner' }));
    await user.click(screen.getByRole('option', { name: 'Orange' }));
    await user.click(dialog.getByRole('button', { name: 'Create project' }));

    await screen.findByRole('heading', { name: 'Route Planner' });
    const created = (await client.listProjects()).find((p) => p.project.name === 'Route Planner');
    expect(created?.project.color).toBe('orange');
  });
});

describe('project page', () => {
  it('goes back to the Projects page from the link before the title', async () => {
    const user = userEvent.setup();
    const { client, project } = await withProject();
    renderApp(client, `#/projects/${project.id}/tasks`);

    await screen.findByRole('navigation', { name: 'Project sections' });
    const back = screen.getAllByRole('link', { name: 'Projects' }).find((link) => link.classList.contains('back-link'));
    expect(back?.textContent).toBe('Projects');
    await user.click(back!);

    await screen.findByRole('heading', { level: 1, name: 'Projects' });
    expect(window.location.hash).toBe('#/projects');
  });

  it('shows the name and purpose below the tabs on Overview only', async () => {
    const user = userEvent.setup();
    const { client, project } = await withProject();
    renderApp(client, `#/projects/${project.id}`);

    const name = await screen.findByRole('textbox', { name: 'Project name' });
    const main = within(screen.getByRole('main'));
    const tabs = main.getByRole('navigation', { name: 'Project sections' });
    const purpose = main.getByRole('textbox', { name: 'Purpose' });
    for (const field of [name, purpose]) {
      expect(tabs.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    const newTask = main.getByRole('link', { name: 'New task' });
    expect(tabs.compareDocumentPosition(newTask) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();

    await user.click(within(tabs).getByRole('link', { name: 'Tasks' }));
    await waitFor(() => expect(main.queryByRole('textbox', { name: 'Project name' })).toBeNull());
    expect(main.queryByRole('textbox', { name: 'Purpose' })).toBeNull();
    expect(main.queryByText(project.name)).toBeNull();

    await user.click(within(tabs).getByRole('link', { name: 'Overview' }));
    expect(await main.findByRole('textbox', { name: 'Project name' })).toBeTruthy();
  });

  it('edits the name and purpose in place on the Overview', async () => {
    const user = userEvent.setup();
    const { client, project } = await withProject();
    renderApp(client, `#/projects/${project.id}`);

    const name = await screen.findByRole('textbox', { name: 'Project name' });
    await user.clear(name);
    await user.type(name, 'Parcel Atlas 2{Enter}');
    const purpose = screen.getByRole('textbox', { name: 'Purpose' });
    await user.click(purpose);
    await user.type(purpose, 'Maps every parcel{Enter}');

    await waitFor(async () => {
      const saved = await client.getProject(project.id);
      expect(saved.project.name).toBe('Parcel Atlas 2');
      expect(saved.project.businessPurpose).toContain('Maps every parcel');
    });
  });
});

describe('workspaces', () => {
  it('shows nothing from one workspace in another', async () => {
    const user = userEvent.setup();
    const { client } = await withProject();
    await client.createWorkspace('Personal projects');
    renderApp(client, '#/projects');

    // The project's card: its name is the link, and its counts are on the card.
    const link = await within(screen.getByRole('main')).findByRole('link', { name: 'Parcel Atlas' });
    expect(link.closest('.project-card')?.textContent).toContain('Open');
    // Workspaces are changed from the menu on the logo, and managed in Settings.
    await user.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('link', { name: 'Settings' }));
    const other = (await screen.findByText('Personal projects')).closest('li');
    if (!other) throw new Error('expected a row for the other workspace');
    await user.click(within(other).getByRole('button', { name: 'Open' }));

    await screen.findByText('This workspace has no projects yet');
    expect(screen.queryByText('Parcel Atlas')).toBeNull();
  });

  it('changes workspace from the menu on the logo', async () => {
    const user = userEvent.setup();
    const { client } = await withProject();
    await client.createWorkspace('Personal projects');
    const archived = await client.createWorkspace('Old things');
    await client.archiveWorkspace(archived.id);
    renderApp(client, '#/projects');
    await within(screen.getByRole('main')).findByRole('link', { name: 'Parcel Atlas' });

    const brand = screen.getByRole('button', { name: 'Prodometer' });
    expect(brand.getAttribute('aria-haspopup')).toBe('menu');
    expect(brand.getAttribute('aria-expanded')).toBe('false');
    expect(brand.querySelector('svg.workspace-switch-chevron')).not.toBeNull();

    await user.click(brand);
    const menu = await screen.findByRole('menu', { name: 'Workspaces' });
    expect(brand.getAttribute('aria-expanded')).toBe('true');
    // The open workspace is checked; an archived one is not offered.
    const choices = within(menu).getAllByRole('menuitemradio');
    expect(choices.map((c) => [c.textContent, c.getAttribute('aria-checked')])).toEqual([
      ['Personal', 'true'],
      ['Personal projects', 'false'],
    ]);

    await user.click(within(menu).getByRole('menuitemradio', { name: 'Personal projects' }));
    await screen.findByText('This workspace has no projects yet');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByText('Parcel Atlas')).toBeNull();

    // Escape closes it, and the menu leads to Settings.
    await user.click(brand);
    await screen.findByRole('menu', { name: 'Workspaces' });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    await user.click(brand);
    await user.click(await screen.findByRole('menuitem', { name: 'Manage workspaces' }));
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
  });

  it('shows an icon beside each workspace name that suits it, and changes it from a popup', async () => {
    const user = userEvent.setup();
    const { client } = await withProject();
    const other = await client.createWorkspace('Work');
    renderApp(client, '#/settings');

    // "Personal" and "Work" are common names, so each starts with a fitting icon.
    const personal = await screen.findByRole('combobox', { name: 'Icon for Personal' });
    const work = screen.getByRole('combobox', { name: 'Icon for Work' });
    expect(personal.textContent).toBe('Person');
    expect(work.textContent).toBe('Briefcase');
    expect(personal.closest('li')?.textContent).toContain('Personal');

    await user.click(work);
    const card = await screen.findByRole('listbox', { name: 'Workspace icon and color' });
    // Twenty icons, and under them a dot for each folder colour.
    expect(within(within(card).getByRole('group', { name: 'Icon' })).getAllByRole('option')).toHaveLength(20);
    const dots = within(within(card).getByRole('group', { name: 'Color' })).getAllByRole('option');
    expect(dots.map((d) => d.getAttribute('aria-label'))).toEqual(['Blue', 'Teal', 'Green', 'Yellow', 'Orange', 'Red', 'Pink', 'Purple', 'Grey']);
    expect(dots.some((d) => d.getAttribute('aria-selected') === 'true')).toBe(false);
    expect(within(card).getByRole('option', { name: 'Briefcase' }).getAttribute('aria-selected')).toBe('true');

    // The card stays open, so an icon and a colour can both be chosen.
    const stored = async () => (await client.listWorkspaces()).workspaces.find((w) => w.id === other.id);
    await user.click(within(card).getByRole('option', { name: 'Rocket' }));
    await waitFor(async () => expect((await stored())?.icon).toBe('rocket'));
    await user.click(within(card).getByRole('option', { name: 'Teal' }));
    await waitFor(async () => expect((await stored())?.color).toBe('teal'));
    await waitFor(() => expect(within(card).getByRole('option', { name: 'Teal' }).getAttribute('aria-selected')).toBe('true'));
    expect(screen.queryByRole('listbox')).not.toBeNull();
    // The icon is drawn in the colour, and the button says so.
    const button = screen.getByRole('combobox', { name: 'Icon for Work' });
    expect(button.textContent).toBe('Rocket, teal');
    expect(button.style.color).toBe('var(--project-color-teal)');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();

    // By keyboard: open, move a row down, pick; then down to the dots and across.
    button.focus();
    await user.keyboard('{Enter}{ArrowDown}{Enter}');
    await waitFor(async () => expect((await stored())?.icon).toBe('camera'));
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowRight}{ArrowRight}{Enter}');
    await waitFor(async () => expect((await stored())?.color).toBe('green'));
    await user.keyboard('{Escape}');

    // The logo menu shows the same icons.
    await user.click(screen.getByRole('button', { name: 'Prodometer' }));
    const menu = await screen.findByRole('menu', { name: 'Workspaces' });
    const glyph = within(menu).getByRole('menuitemradio', { name: 'Work' }).querySelector<SVGElement>('svg.select-option-icon');
    expect(glyph?.style.color).toBe('var(--project-color-green)');
    // A workspace with no colour chosen is drawn in the menu's usual icon colour.
    expect(within(menu).getByRole('menuitemradio', { name: 'Personal' }).querySelector<SVGElement>('svg.select-option-icon')?.style.color).toBe('');
  });

  it('removes a workspace in Settings only after its name is typed', async () => {
    const user = userEvent.setup();
    const { client } = await withProject();
    const other = await client.createWorkspace('Personal projects');
    renderApp(client, '#/settings');

    const row = async (name: string) => {
      const li = (await screen.findByText(name)).closest('li');
      if (!li) throw new Error(`expected a row for ${name}`);
      return li;
    };
    await user.click(within(await row('Personal projects')).getByRole('button', { name: 'Remove' }));
    const confirm = screen.getByRole('button', { name: 'Remove workspace' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    await user.type(screen.getByRole('textbox', { name: /type the workspace name/ }), 'personal');
    await user.click(confirm);
    await screen.findByText('Type the workspace name exactly to confirm removing it.');
    expect((await client.listWorkspaces()).workspaces).toHaveLength(2);

    await user.clear(screen.getByRole('textbox', { name: /type the workspace name/ }));
    await user.type(screen.getByRole('textbox', { name: /type the workspace name/ }), 'Personal projects');
    await user.click(screen.getByRole('button', { name: 'Remove workspace' }));
    await waitFor(() => expect(screen.queryByText('Personal projects')).toBeNull());
    expect((await client.listWorkspaces()).workspaces.map((w) => w.id)).not.toContain(other.id);
    // With one workspace left it cannot be removed.
    expect(within(await row('Personal')).queryByRole('button', { name: 'Remove' })).toBeNull();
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
