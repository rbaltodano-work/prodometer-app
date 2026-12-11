// A task's review in the task window, against the stand-in with a stand-in Git reader.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ClientProvider } from '../../app/client';
import { folderDiff, type DiffReader } from '../../services/memory/diffReader';
import { MemoryClient } from '../../services/memory/memoryClient';
import { TaskDialog } from './TaskDialog';

afterEach(cleanup);

const SHA = 'abcdef1234';

const diffs: DiffReader = {
  diff: async (_ws, _repo, request) =>
    request?.source === 'commit' && request.commit === SHA
      ? folderDiff({
          source: 'commit', state: 'ok', checkedAt: Date.now(), base: 'abc0000',
          commit: { hash: SHA.padEnd(40, '0'), shortHash: SHA.slice(0, 7), parents: [], subject: 'Round the areas', body: '', author: 'Agent', committedAt: Date.now(), filesChanged: 2, insertions: 2, deletions: 1 },
          files: [
            {
              path: 'src/map/area.ts', oldPath: null, change: 'modified', binary: false, insertions: 1, deletions: 1, truncated: false,
              hunks: [{ header: '@@ -1 +1 @@', lines: [
                { kind: 'removed', text: 'return w * h;', oldLine: 1, newLine: null },
                { kind: 'added', text: 'return Math.round(w * h);', oldLine: null, newLine: 1 },
              ] }],
            },
            { path: 'README.md', oldPath: null, change: 'modified', binary: false, insertions: 1, deletions: 0, truncated: false, hunks: [{ header: '@@ -1 +1,2 @@', lines: [{ kind: 'added', text: 'Areas are rounded.', oldLine: null, newLine: 2 }] }] },
          ],
        })
      : folderDiff({ source: 'commit', state: 'no_commit', checkedAt: Date.now(), message: 'No such commit.' }),
};

async function inReview() {
  const client = new MemoryClient({ diffs });
  const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
  await client.addRepository(project.id, { name: 'atlas', localPath: '/work/atlas' });
  const task = await client.createTask({ projectId: project.id, title: 'Round the areas', status: 'todo' });
  const session = client.dev.registerSession({ projectId: project.id, agentName: 'Agent', scopes: ['src/map'] });
  client.dev.claimTask(task.id, session);
  await client.linkCommit(task.id, SHA);
  await client.linkPullRequest(task.id, 'https://github.com/example-org/atlas/pull/3');
  client.dev.submitForReview(task.id, session, 'Rounded them.', [{ path: 'src/map/area.ts', note: 'The rounding mode' }]);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ClientProvider client={client}>
        <TaskDialog taskId={task.id} onClose={() => {}} />
      </ClientProvider>
    </QueryClientProvider>,
  );
  return { client, task };
}

describe('task changes', () => {
  it('shows the commit with scope and focus, takes line comments, and sends work back with them alone', async () => {
    const user = userEvent.setup();
    const { client, task } = await inReview();
    const changes = await screen.findByLabelText("Changes in this task's commits");
    expect(within(changes).getByText('Round the areas')).toBeTruthy();
    expect(changes.textContent).toMatch(/1 file changed outside the scope the agent declared \(src\/map\): README\.md/);
    expect(within(changes).getByText('The rounding mode', { exact: false })).toBeTruthy();
    expect(changes.textContent).toMatch(/0 of 2 looked at/);

    await user.click(within(changes).getAllByText('src/map/area.ts').find((el) => el.closest('summary'))!);
    await user.click(within(changes).getByRole('button', { name: 'Comment on line 1 of src/map/area.ts' }));
    await user.type(within(changes).getByRole('textbox', { name: /^Comment on line 1\./ }), 'Use banker’s rounding');
    await user.click(within(changes).getByRole('button', { name: 'Comment' }));
    expect(await within(changes).findByText('Use banker’s rounding')).toBeTruthy();
    const comment = (await client.getTask(task.id)).comments.at(-1)!;
    expect(comment.anchor).toEqual({ repositoryId: expect.any(String), commitSha: SHA, path: 'src/map/area.ts', side: 'new', lineStart: 1, lineEnd: 1 });

    const readme = within(changes).getAllByText('README.md').map((el) => el.closest('summary')).find(Boolean)!;
    await user.click(within(readme).getByRole('checkbox'));
    expect(await within(changes).findByText(/1 of 2 looked at/)).toBeTruthy();

    // The browser preview says where pull request status is shown, and stays quiet about it.
    expect(screen.getByText('https://github.com/example-org/atlas/pull/3')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Request changes' }));
    expect((await client.getTask(task.id)).status).toBe('in_progress');
    expect(await screen.findByText('In your comments on the changed lines, below.')).toBeTruthy();
  });
});
