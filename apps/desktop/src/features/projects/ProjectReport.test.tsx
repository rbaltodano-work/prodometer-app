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

describe('the Progress card', () => {
  it('lists this week’s completed tasks and keeps milestones in the same module', async () => {
    let timestamp = Date.now() - 100;
    const client = new MemoryClient({ now: () => ++timestamp });
    const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
    const tasks = [];
    for (let i = 1; i <= LISTED_TASKS + 2; i += 1) tasks.push(await client.createTask({ projectId: project.id, title: `Task ${i}` }));
    for (const task of tasks) await client.moveTask(task.id, { status: 'done' });
    await client.moveTask(tasks.at(-1)!.id, { status: 'todo' });
    const milestone = await client.addMilestone(project.id, { title: 'Pilot' });
    await client.setMilestoneCompleted(milestone.id, true);

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ClientProvider client={client}>
          <Overview projectId={project.id} />
        </ClientProvider>
      </QueryClientProvider>,
    );

    const heading = await screen.findByRole('heading', { name: 'Progress' });
    expect(within(heading).getByRole('link', { name: 'Progress' }).getAttribute('href')).toContain(`/projects/${project.id}/metrics`);
    await screen.findByText('Completed this week');
    expect(screen.getByRole('checkbox', { name: 'Pilot' })).toHaveProperty('checked', true);
    expect(screen.queryByText('Milestones completed')).toBeNull();
    expect(screen.queryByText('Other work')).toBeNull();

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
  });

  it('adds and completes a milestone inside Progress', async () => {
    const user = userEvent.setup();
    const { client, project } = await setup();

    await screen.findByText('No tasks completed this week.');
    await user.type(screen.getByRole('textbox', { name: 'New milestone' }), 'Pilot');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Pilot' }));
    await waitFor(async () => expect((await client.getProject(project.id)).milestones[0]?.completedAt).toEqual(expect.any(Number)));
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

  it('opens Make a report from the bottom with This week selected', async () => {
    const user = userEvent.setup();
    await setup();

    const button = await screen.findByRole('button', { name: 'Make a report' });
    const taskHeading = await screen.findByRole('heading', { name: 'Completed this week' });
    expect(taskHeading.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'Period' })).toBeNull();
    await user.click(button);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('combobox', { name: 'Range' }).textContent).toContain('This week');
  });
});
