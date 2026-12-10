// Interface tests for search, keyboard shortcuts and the customisable Overview. Like
// App.test.tsx they drive the real screens against the in-browser stand-in.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../app/App';
import { ClientProvider } from '../../app/client';
import { forgetLayouts } from '../../app/overviewLayout';
import { MemoryClient } from '../../services/memory/memoryClient';

afterEach(() => {
  cleanup();
  window.location.hash = '';
  window.localStorage.clear();
  forgetLayouts();
});

function renderApp(client: MemoryClient, hash = '#/') {
  window.location.hash = hash;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ClientProvider client={client}>
        <App />
      </ClientProvider>
    </QueryClientProvider>,
  );
}

async function withTasks() {
  const client = new MemoryClient();
  const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
  const task = await client.createTask({ projectId: project.id, title: 'Add county filter', description: 'Filter by county.' });
  await client.createContextRecord({ projectId: project.id, category: 'persistent', title: 'Conventions', body: 'County codes are three digits.' });
  return { client, project, task };
}

const sectionTitles = () => within(screen.getByRole('main')).getAllByRole('heading', { level: 2 }).map((h) => h.textContent);

describe('search', () => {
  it('opens with Ctrl+K, finds a task by its words, and opens it from the keyboard', async () => {
    const user = userEvent.setup();
    const { client, task } = await withTasks();
    renderApp(client);
    await screen.findByRole('heading', { name: 'Projects' });

    await user.keyboard('{Control>}k{/Control}');
    const field = await screen.findByRole('combobox', { name: 'Search' });
    await user.type(field, 'county');

    const results = await screen.findByRole('listbox', { name: 'Results' });
    await waitFor(() => expect(within(results).getAllByRole('option')).toHaveLength(2));
    const [first, second] = within(results).getAllByRole('option');
    expect(first?.textContent).toContain('ATLAS-1');
    expect(first?.getAttribute('aria-selected')).toBe('true');
    expect(second?.textContent).toContain('Conventions');

    // Down to the context record and back up to the task.
    await user.keyboard('{ArrowDown}');
    expect(second?.getAttribute('aria-selected')).toBe('true');
    expect(field.getAttribute('aria-activedescendant')).toBe(second?.id);
    await user.keyboard('{ArrowUp}{Enter}');

    await waitFor(() => expect(window.location.hash).toContain(`task=${task.id}`));
    // The panel plays its exit before it goes.
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Search' })).toBeNull());
    expect(await screen.findByRole('heading', { name: /Add county filter/ })).toBeTruthy();
  });

  it('opens from the sidebar, says when nothing matches, and closes with Esc', async () => {
    const user = userEvent.setup();
    const { client } = await withTasks();
    renderApp(client);

    await user.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('button', { name: /Search/ }));
    await user.type(await screen.findByRole('combobox', { name: 'Search' }), 'zebra');
    expect(await screen.findByText('Nothing matches “zebra”.')).toBeTruthy();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Search' })).toBeNull());
  });

  it('opens a context result on its project’s Context tab', async () => {
    const user = userEvent.setup();
    const { client, project } = await withTasks();
    renderApp(client);

    await user.keyboard('/');
    await user.type(await screen.findByRole('combobox', { name: 'Search' }), 'three digits');
    await user.click(await screen.findByRole('option', { name: /Conventions/ }));
    await waitFor(() => expect(window.location.hash).toBe(`#/projects/${project.id}/context`));
  });
});

describe('keyboard shortcuts', () => {
  it('goes to a page with g then a key, and starts a new task with c', async () => {
    const user = userEvent.setup();
    const { client } = await withTasks();
    renderApp(client);
    await screen.findByRole('heading', { name: 'Projects' });

    await user.keyboard('gt');
    await waitFor(() => expect(window.location.hash).toBe('#/tasks'));
    await user.keyboard('gi');
    await waitFor(() => expect(window.location.hash).toBe('#/inbox'));

    await user.keyboard('c');
    await waitFor(() => expect(window.location.hash).toBe('#/inbox?new=task'));
    expect(await screen.findByRole('dialog', { name: 'New task' })).toBeTruthy();

    // With the dialog open, and while typing in it, keys are text, not shortcuts.
    await user.keyboard('gp');
    expect(window.location.hash).toBe('#/inbox?new=task');
  });

  it('lists the shortcuts on ?', async () => {
    const user = userEvent.setup();
    const { client } = await withTasks();
    renderApp(client);
    await screen.findByRole('heading', { name: 'Projects' });

    await user.keyboard('?');
    const help = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(help).getByText('Go to Tasks')).toBeTruthy();
    expect(within(help).getAllByText('Search')).toHaveLength(2);
  });
});

describe('customisable overview', () => {
  it('hides, moves and resizes sections with buttons, and keeps the layout', async () => {
    const user = userEvent.setup();
    const { client } = await withTasks();
    const first = renderApp(client);
    await screen.findByRole('heading', { name: 'Projects' });
    expect(sectionTitles()).toEqual(['Projects', 'Due soonest', 'Needs you', 'Agents', 'Recent activity', 'Business value']);

    await user.click(screen.getByRole('button', { name: 'Customise' }));
    await user.click(screen.getByRole('button', { name: 'Hide Agents' }));
    await user.click(screen.getByRole('button', { name: 'Move Needs you earlier' }));
    await user.click(screen.getByRole('button', { name: 'Move Needs you earlier' }));
    expect(screen.getByRole('button', { name: 'Move Needs you earlier' }).hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Make Recent activity half width' }));

    expect(sectionTitles()).toEqual(['Needs you', 'Projects', 'Due soonest', 'Recent activity', 'Business value']);
    const tray = screen.getByRole('group', { name: 'Hidden sections' });
    expect(within(tray).getByRole('button', { name: 'Show Agents' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Recent activity' }).className).not.toContain('widget-wide');

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('button', { name: 'Hide Projects' })).toBeNull();

    // A fresh start of the window reads the same layout back.
    first.unmount();
    forgetLayouts();
    renderApp(client);
    await screen.findByRole('heading', { name: 'Projects' });
    expect(sectionTitles()).toEqual(['Needs you', 'Projects', 'Due soonest', 'Recent activity', 'Business value']);

    await user.click(screen.getByRole('button', { name: 'Customise' }));
    await user.click(screen.getByRole('button', { name: 'Reset to default' }));
    expect(sectionTitles()).toEqual(['Projects', 'Due soonest', 'Needs you', 'Agents', 'Recent activity', 'Business value']);
  });

  it('keeps a separate layout for each workspace', async () => {
    const user = userEvent.setup();
    const { client } = await withTasks();
    const first = renderApp(client);
    await user.click(await screen.findByRole('button', { name: 'Customise' }));
    await user.click(screen.getByRole('button', { name: 'Hide Business value' }));
    first.unmount();

    const other = await client.createWorkspace('Other');
    await client.switchWorkspace(other.id);
    await client.createProject({ name: 'Home lab', key: 'LAB' });
    renderApp(client);
    await screen.findByRole('heading', { name: 'Projects' });
    expect(sectionTitles()).toContain('Business value');
  });
});
