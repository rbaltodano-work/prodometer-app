// The Report card on a project's Overview, against the stand-in.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ClientProvider, useLoad } from '../../app/client';
import type { Id } from '../../domain/types';
import { MemoryClient } from '../../services/memory/memoryClient';
import { LISTED_TASKS, ProjectReport } from './ProjectReport';

afterEach(cleanup);

function Overview({ projectId }: { projectId: Id }) {
  const detail = useLoad(['project', projectId], (c) => c.getProject(projectId));
  return detail.data ? <ProjectReport detail={detail.data} /> : null;
}

async function setup() {
  const client = new MemoryClient();
  const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ClientProvider client={client}>
        <Overview projectId={project.id} />
      </ClientProvider>
    </QueryClientProvider>,
  );
  return { client, project };
}

const figure = (label: string) => screen.getByText(label).closest('.figure')?.querySelector('.figure-value')?.textContent;

describe('the Report card', () => {
  it('shows what this week’s report would say: totals, tasks, milestones and other work', async () => {
    const client = new MemoryClient();
    const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
    const tasks = [];
    for (let i = 1; i <= LISTED_TASKS + 2; i += 1) tasks.push(await client.createTask({ projectId: project.id, title: `Task ${i}` }));
    for (const task of tasks) await client.moveTask(task.id, { status: 'done' });
    await client.moveTask(tasks[0]!.id, { status: 'todo' });
    const milestone = await client.addMilestone(project.id, { title: 'Pilot' });
    await client.setMilestoneCompleted(milestone.id, true);

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ClientProvider client={client}>
          <Overview projectId={project.id} />
        </ClientProvider>
      </QueryClientProvider>,
    );

    await screen.findByText('Completed this week');
    await waitFor(() => expect(figure('Tasks completed')).toBe(String(LISTED_TASKS + 2)));
    expect(figure('Milestone completed')).toBe('1');

    const list = screen.getByText('Completed this week').parentElement!;
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(LISTED_TASKS);
    expect(within(list).getByText('and 2 more in the report')).toBeTruthy();
    // Each title opens its task on the board.
    const link = within(rows[0]!).getByRole('link');
    expect(link.getAttribute('href')).toContain(`/projects/${project.id}/tasks`);
    expect(link.getAttribute('href')).toMatch(/task=/);

    // A task reopened since still counts, and says so.
    expect(screen.getAllByText('Reopened since').length).toBeGreaterThan(0);
    expect(within(screen.getByText('Milestones completed').parentElement!).getByText('Pilot')).toBeTruthy();
    expect(screen.getByText('Other work')).toBeTruthy();
    expect(screen.getByText(/^Tasks created/)).toBeTruthy();
  });

  it('says when nothing was completed, and switches the period', async () => {
    const user = userEvent.setup();
    await setup();

    await screen.findByText('No tasks completed this week.');
    await user.click(screen.getByRole('radio', { name: 'Last week' }));
    await screen.findByText('No tasks completed last week.');
    expect(screen.getByRole('radio', { name: 'Last week' }).getAttribute('aria-checked')).toBe('true');
  });

  it('keeps the progress controls and the ring', async () => {
    const user = userEvent.setup();
    const { client, project } = await setup();

    const ring = await screen.findByRole('img', { name: /^Progress now/ });
    expect(ring.getAttribute('aria-label')).toContain('No progress entered yet');
    await user.type(screen.getByLabelText('Progress, percent'), '30');
    await user.click(screen.getByRole('button', { name: 'Set' }));
    await waitFor(async () => expect((await client.getProject(project.id)).progress.percent).toBe(30));
    await waitFor(() => expect(screen.getByRole('img', { name: /^Progress now/ }).getAttribute('aria-label')).toContain('30%'));
  });

  it('opens Make a report on the period shown', async () => {
    const user = userEvent.setup();
    await setup();

    await user.click(await screen.findByRole('radio', { name: 'This month' }));
    await user.click(screen.getByRole('button', { name: 'Make a report' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('combobox', { name: 'Range' }).textContent).toContain('This month');
  });
});
