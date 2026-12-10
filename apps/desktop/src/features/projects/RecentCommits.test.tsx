// The Overview's recent commits against the stand-in, with a stand-in Git reader.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ClientProvider, useLoad } from '../../app/client';
import type { Id, RepositoryCommit } from '../../domain/types';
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
        recentCommits: [commit('d', ['c'], 'Fourth'), commit('c', ['b'], 'Third'), commit('b', ['a'], 'Second'), commit('a', [], 'First')],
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

async function renderOverview(git: GitReader | null, links: { name: string; localPath: string }[]) {
  const client = new MemoryClient({ git });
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
  it('shows the three newest commits of each repository, with a link to the rest', async () => {
    const { project } = await renderOverview(reader, [
      { name: 'web', localPath: '/work/atlas-web' },
      { name: 'import', localPath: '/work/gone' },
    ]);

    const commits = await screen.findByRole('list', { name: 'Recent commits of web' });
    const rows = within(commits).getAllByRole('listitem');
    expect(rows.map((row) => row.querySelector('.commit-subject')?.textContent)).toEqual(['Fourth', 'Third', 'Second']);
    expect(rows[0]!.querySelector('svg.commit-graph')).not.toBeNull();
    expect(screen.queryByRole('button', { name: /earlier commit/ })).toBeNull();
    expect(screen.getByText('web')).toBeTruthy();
    expect(await screen.findByText('Folder not found')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'All repositories' }).getAttribute('href')).toContain(`/projects/${project.id}/repositories`);
  });

  it('shows nothing when no repository is linked or Git cannot be read', async () => {
    const empty = await renderOverview(reader, []);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(empty.view.container.textContent).toBe('');
    cleanup();

    const noGit = await renderOverview(null, [{ name: 'web', localPath: '/work/atlas-web' }]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(noGit.view.container.textContent).toBe('');
  });
});
