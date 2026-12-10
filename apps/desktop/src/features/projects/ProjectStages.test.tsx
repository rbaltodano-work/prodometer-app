import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../app/App';
import { ClientProvider } from '../../app/client';
import { forgetStageOrders } from '../../app/stageOrder';
import type { ProjectStatus } from '../../domain/types';
import { MemoryClient } from '../../services/memory/memoryClient';

beforeEach(() => {
  window.localStorage.clear();
  forgetStageOrders();
});

afterEach(() => {
  cleanup();
  window.location.hash = '';
  window.localStorage.clear();
  forgetStageOrders();
});

async function workspace(stages: readonly ProjectStatus[]) {
  const client = new MemoryClient();
  for (const [i, status] of stages.entries()) await client.createProject({ name: `Project ${status}`, key: `P${i}`, status });
  return client;
}

function renderPage(client: MemoryClient) {
  window.location.hash = '#/projects';
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ClientProvider client={client}>
        <App />
      </ClientProvider>
    </QueryClientProvider>,
  );
}

const headings = (main: HTMLElement) => within(main).getAllByRole('heading', { level: 2 }).map((h) => h.querySelector('.stage-name')?.textContent);

describe('stage sections on the Projects page', () => {
  it('has a section per stage that has projects, with its projects under its name', async () => {
    const client = await workspace(['planning', 'active', 'on_hold']);
    renderPage(client);
    const main = screen.getByRole('main');
    await within(main).findByRole('heading', { level: 2, name: /Active/ });

    expect(headings(main)).toEqual(['Active', 'On hold', 'Planning']);
    expect(within(within(main).getByRole('list', { name: 'Active' })).getAllByRole('link').map((a) => a.textContent)).toEqual(['Project active']);
    expect(within(within(main).getByRole('list', { name: 'Planning' })).getAllByRole('link').map((a) => a.textContent)).toEqual(['Project planning']);
  });

  it('picks up the whole section when its name is dragged, not only its heading', async () => {
    const client = await workspace(['active', 'planning']);
    renderPage(client);
    const main = screen.getByRole('main');
    const planning = await within(main).findByRole('button', { name: 'Planning' });

    fireEvent.pointerDown(planning, { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, clientX: 10, clientY: 100 });
    fireEvent.pointerMove(document, { pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 1, clientX: 10, clientY: 60 });

    // The carried copy has the heading and the project's card, and is hidden from the screen reader and inert.
    const carried = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('.reorder-overlay .stage-carried');
      if (!found) throw new Error('nothing is being carried');
      return found;
    });
    expect(carried.textContent).toContain('Planning');
    expect(within(carried).getByRole('link', { name: 'Project planning', hidden: true })).toBeTruthy();
    expect(carried.getAttribute('aria-hidden')).toBe('true');
    expect(carried.hasAttribute('inert')).toBe(true);
    // The section itself stays in the list, marked as the one being dragged.
    expect(main.querySelector('.stage-list > li[data-dragging="true"] .stage-name')?.textContent).toBe('Planning');

    fireEvent.pointerUp(document, { pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX: 10, clientY: 60 });
    await waitFor(() => expect(main.querySelector('.stage-list > li[data-dragging="true"]')).toBeNull());
    expect(headings(main)).toEqual(['Active', 'Planning']);
  });

  it('moves a section with Alt+arrow keys, remembers it, and lists the status drop-down the same way', async () => {
    const user = userEvent.setup();
    const client = await workspace(['active', 'on_hold', 'planning']);
    renderPage(client);
    const main = screen.getByRole('main');
    const planning = await within(main).findByRole('button', { name: 'Planning' });

    planning.focus();
    await user.keyboard('{Alt>}{ArrowUp}{ArrowUp}{/Alt}');
    expect(headings(main)).toEqual(['Planning', 'Active', 'On hold']);
    // The moved section keeps focus, so it can be moved again.
    expect(document.activeElement?.textContent).toBe('Planning');

    // A fresh window reads the same order back.
    cleanup();
    forgetStageOrders();
    renderPage(client);
    await waitFor(() => expect(headings(screen.getByRole('main'))).toEqual(['Planning', 'Active', 'On hold']));

    // The status drop-down in the form lists the stages in that order. Maintenance has no
    // section (no projects), and stays after the stage it followed.
    await user.click(within(screen.getByRole('main')).getByRole('button', { name: 'New project' }));
    await user.click(await screen.findByRole('combobox', { name: 'Status' }));
    const options = within(await screen.findByRole('listbox')).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Planning', 'Active', 'On hold', 'Maintenance', 'Archived', 'Completed']);
  });
});
