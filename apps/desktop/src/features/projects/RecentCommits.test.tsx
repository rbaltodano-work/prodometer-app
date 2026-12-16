// The Overview's recent commits against the stand-in, with a stand-in Git reader.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClientProvider, useLoad } from '../../app/client';
import type { Id, RepositoryCommit } from '../../domain/types';
import { folderDiff, type DiffReader } from '../../services/memory/diffReader';
import { folderStatus, type GitReader } from '../../services/memory/gitReader';
import { MemoryClient } from '../../services/memory/memoryClient';
import { RecentCommitsSection } from './RecentCommits';

afterEach(cleanup);

const NOW = Date.now();

function commit(id: string, parents: string[], subject: string): RepositoryCommit {
  const hash = id.repeat(40);
  return { hash, shortHash: hash.slice(0, 7), parents: parents.map((p) => p.repeat(40)), subject, body: '', author: 'Test Person', committedAt: NOW, filesChanged: 0, insertions: 0, deletions: 0 };
}

const reader: GitReader = {
  gitVersion: '2.56.1',
  async read(path) {
    if (path === '/work/atlas-web') {
      return folderStatus({
        state: 'ok', checkedAt: NOW, root: path, branch: 'main', headHash: 'd'.repeat(40), upstream: null,
        changes: { staged: 0, unstaged: 0, untracked: 0, conflicted: 0 },
        recentCommits: [
          commit('e', ['d', 'c'], 'Commit 14'),
          commit('d', ['b'], 'Commit 13'),
          commit('c', ['b'], 'Commit 12'),
          ...Array.from({ length: 11 }, (_, i) => {
            const n = 11 - i;
            return commit(n.toString(16), n > 1 ? [(n - 1).toString(16)] : [], `Commit ${n}`);
          }),
        ],
        remoteUrl: null, defaultBranch: 'main',
      });
    }
    return folderStatus({ state: 'missing', checkedAt: NOW, message: 'There is no folder at that path on this computer.' });
  },
};

function Overview({ projectId }: { projectId: Id }) {
  const detail = useLoad(['project', projectId], (c) => c.getProject(projectId));
  return detail.data ? <RecentCommitsSection detail={detail.data} /> : null;
}

async function renderOverview(git: GitReader | null, links: { name: string; localPath: string }[], diffs?: DiffReader) {
  const client = new MemoryClient({ git, diffs });
  const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
  for (const link of links) await client.addRepository(project.id, link);
  const view = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ClientProvider client={client}>
        <Overview projectId={project.id} />
      </ClientProvider>
    </QueryClientProvider>,
  );
  return { project, view };
}

describe('recent commits on the project overview', () => {
  it('shows the author and changed lines when a commit is focused', async () => {
    const user = userEvent.setup();
    const diff = vi.fn<DiffReader['diff']>(async () => folderDiff({
      source: 'commit', state: 'ok', checkedAt: NOW,
      files: [{
        path: 'src/map.ts', oldPath: null, change: 'modified', binary: false, insertions: 1, deletions: 1, truncated: false,
        hunks: [{ header: '@@ -1 +1 @@', lines: [
          { kind: 'removed', text: 'const zoom = 10;', oldLine: 1, newLine: null },
          { kind: 'added', text: 'const zoom = 12;', oldLine: null, newLine: 1 },
        ] }],
      }],
    }));
    await renderOverview(reader, [{ name: 'web', localPath: '/work/atlas-web' }], { diff });
    const history = await screen.findByRole('list', { name: 'Commit history of web' });
    expect(diff).not.toHaveBeenCalled();
    await user.click(within(history).getByText('Commit 14'));
    const preview = within(await screen.findByRole('tooltip'));
    expect(preview.getByText('Test Person')).toBeTruthy();
    expect(await preview.findByText('src/map.ts')).toBeTruthy();
    expect(preview.getByText('+ const zoom = 12;')).toBeTruthy();
    expect(diff).toHaveBeenCalledWith(expect.any(String), expect.any(String), { source: 'commit', commit: 'e'.repeat(40), ignoreWhitespace: false });
  });

  it('shows the branch graph and expands earlier commits directly on the Overview', async () => {
    const user = userEvent.setup();
    const { project } = await renderOverview(reader, [
      { name: 'web', localPath: '/work/atlas-web' },
      { name: 'import', localPath: '/work/gone' },
    ]);

    const commits = await screen.findByRole('list', { name: 'Commit history of web' });
    expect(within(commits).getAllByRole('listitem')).toHaveLength(12);
    expect(within(commits).getByText('Commit 14')).toBeTruthy();
    expect(commits.querySelector('.commit-graph .commit-line[data-branch="1"]')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show 2 earlier commits' }));
    expect(within(commits).getAllByRole('listitem')).toHaveLength(14);
    expect(within(commits).getByText('Commit 1')).toBeTruthy();
    expect(screen.getByText('web')).toBeTruthy();
    expect(await screen.findByText('Folder not found')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Repositories' }).getAttribute('href')).toContain(`/projects/${project.id}/repositories`);
  });

  it('shows an empty Repositories module, and lists linked repositories without local Git', async () => {
    await renderOverview(reader, []);
    expect(await screen.findByText('No repositories linked.')).toBeTruthy();
    cleanup();

    await renderOverview(null, [{ name: 'web', localPath: '/work/atlas-web' }]);
    expect(await screen.findByRole('heading', { name: 'Repositories' })).toBeTruthy();
    expect(screen.getByText('web')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Commit history of web' })).toBeNull();
  });
});
