// The Repositories tab against the stand-in, with a stand-in Git reader.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ClientProvider, useLoad } from '../../app/client';
import type { Id, RepositoryCommit } from '../../domain/types';
import { folderStatus, type GitReader } from '../../services/memory/gitReader';
import { MemoryClient } from '../../services/memory/memoryClient';
import { RepositoriesTab } from './RepositoriesTab';

afterEach(cleanup);

const NOW = Date.now();

/** Ends the card's closing fade. jsdom has no TransitionEvent, so React listens for the prefixed name there. */
function endFade(element: Element) {
  for (const name of ['transitionend', 'webkitTransitionEnd']) {
    const event = new Event(name, { bubbles: true });
    Object.defineProperty(event, 'propertyName', { value: 'opacity' });
    fireEvent(element, event);
  }
}

function commit(id: string, parents: string[], subject: string, author: string, minutesAgo: number, more: Partial<RepositoryCommit> = {}): RepositoryCommit {
  const hash = id.repeat(40);
  return {
    hash, shortHash: hash.slice(0, 7), parents: parents.map((p) => p.repeat(40)), subject, body: '', author,
    committedAt: NOW - minutesAgo * 60_000, filesChanged: 0, insertions: 0, deletions: 0, ...more,
  };
}

const reader: GitReader = {
  gitVersion: '2.56.1',
  async read(path) {
    if (path === '/work/atlas-web') {
      return folderStatus({
        state: 'ok', checkedAt: NOW, root: '/work/atlas-web', branch: 'feature/parcels', headHash: 'b'.repeat(40),
        upstream: { name: 'origin/feature/parcels', ahead: 2, behind: 0 },
        changes: { staged: 1, unstaged: 2, untracked: 1, conflicted: 0 },
        recentCommits: [
          commit('m', ['b', 's'], 'Merge the parcel outlines', 'Test Person', 5, { filesChanged: 1, insertions: 128, deletions: 42 }),
          commit('s', ['a'], 'Draw parcel outlines', 'Other Person', 30, { body: 'Outlines come from the survey layer.' }),
          commit('b', ['a'], 'Tidy the legend', 'Test Person', 60),
          commit('a', [], 'Start', 'Test Person', 120),
        ],
        remoteUrl: 'https://example.invalid/atlas-web.git', defaultBranch: 'main',
      });
    }
    return folderStatus({ state: 'missing', checkedAt: NOW, message: 'There is no folder at that path on this computer.' });
  },
};

function Tab({ projectId }: { projectId: Id }) {
  const detail = useLoad(['project', projectId], (c) => c.getProject(projectId));
  return detail.data ? <RepositoriesTab detail={detail.data} /> : null;
}

async function renderTab(git: GitReader | null, links: { name: string; localPath: string }[] = []) {
  const client = new MemoryClient({ git });
  const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
  for (const link of links) await client.addRepository(project.id, link);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ClientProvider client={client}>
        <Tab projectId={project.id} />
      </ClientProvider>
    </QueryClientProvider>,
  );
  return { client, project };
}

describe('repositories tab', () => {
  it('links a folder and shows what Git says about it', async () => {
    const user = userEvent.setup();
    await renderTab(reader);

    await user.type(await screen.findByLabelText('Name'), 'web');
    await user.type(screen.getByLabelText(/^Folder on this computer/), '/work/atlas-web');
    await user.click(screen.getByRole('button', { name: 'Link repository' }));

    const item = await screen.findByRole('listitem', { name: 'web' });
    await within(item).findByText('feature/parcels');
    expect(within(item).getByText('3 uncommitted changes')).toBeTruthy();
    expect(within(item).getByText(/2 commits not pushed/)).toBeTruthy();
    expect(within(item).getByText('1 staged · 2 changed, not staged · 1 new file Git does not track yet')).toBeTruthy();
    expect(within(item).getByText('https://example.invalid/atlas-web.git')).toBeTruthy();
    expect(within(item).getByText(/from Git/)).toBeTruthy();
    const commits = within(item).getByRole('list', { name: 'Commit history of web' });
    const rows = within(commits).getAllByRole('listitem');
    expect(rows.map((row) => row.querySelector('.commit-subject')?.textContent)).toEqual(['Merge the parcel outlines', 'Draw parcel outlines', 'Tidy the legend', 'Start']);
    // The merged-in commit sits on its own lane, drawn as from the side.
    expect(rows[1]!.classList.contains('commit-row-side')).toBe(true);
    expect(rows[2]!.classList.contains('commit-row-side')).toBe(false);
  });

  it('shows a card with the author, message and changed lines for the commit under the pointer or focus', async () => {
    const user = userEvent.setup();
    await renderTab(reader, [{ name: 'web', localPath: '/work/atlas-web' }]);
    const commits = await screen.findByRole('list', { name: 'Commit history of web' });
    const [merge, side, tidy] = within(commits).getAllByRole('listitem');
    const graphOf = (row: HTMLElement) => row.querySelector('.commit-graph-hit') as HTMLElement;
    const dotOf = (row: HTMLElement) => row.querySelector('.commit-dot') as SVGElement;

    // Pointing at the words does nothing; pointing at the graph opens the card.
    await user.hover(merge!.querySelector('.commit-subject')!);
    expect(document.querySelector('.commit-card')).toBeNull();
    await user.hover(graphOf(merge!));
    let card = document.querySelector('.commit-card') as HTMLElement;
    expect(card.textContent).toContain('Test Person');
    expect(card.textContent).toContain('5 min ago');
    expect(card.textContent).toContain('1 file changed');
    expect(card.textContent).toContain('+128');
    expect(card.textContent).toContain('−42');
    // The merge meets both branches, so nothing fades.
    expect(document.querySelectorAll('.commit-dim')).toHaveLength(0);

    // Moving to the side branch's commit moves the same card there and fades the main line.
    await user.hover(graphOf(side!));
    expect(document.querySelector('.commit-card')).toBe(card);
    expect(card.style.getPropertyValue('--commit-row')).toBe('1');
    expect(dotOf(side!).classList.contains('commit-dim')).toBe(false);
    expect(dotOf(tidy!).classList.contains('commit-dim')).toBe(true);
    expect(merge!.querySelector('.commit-line-low[data-branch="1"]')!.classList.contains('commit-dim')).toBe(false);
    expect(merge!.querySelector('.commit-line-low[data-branch="0"]')!.classList.contains('commit-dim')).toBe(true);

    // Leaving the graph settles the card out, then removes it, and the fade lifts.
    await user.unhover(graphOf(side!));
    await waitFor(() => expect(card.classList.contains('commit-card-leaving')).toBe(true));
    expect(document.querySelectorAll('.commit-dim')).toHaveLength(0);
    // Coming back while it fades turns the same card round, at the new commit: it is not
    // removed and opened afresh, which would start its entrance over.
    await user.hover(graphOf(tidy!));
    expect(document.querySelector('.commit-card')).toBe(card);
    expect(card.classList.contains('commit-card-leaving')).toBe(false);
    expect(card.style.getPropertyValue('--commit-row')).toBe('2');
    await user.unhover(graphOf(tidy!));
    await waitFor(() => expect(card.classList.contains('commit-card-leaving')).toBe(true));
    endFade(card);
    expect(document.querySelector('.commit-card')).toBeNull();

    // From the keyboard: focus moves the card, Escape closes it.
    act(() => side!.focus());
    card = document.querySelector('.commit-card') as HTMLElement;
    expect(card.textContent).toContain('Other Person');
    expect(card.textContent).toContain('Outlines come from the survey layer.');
    expect(card.textContent).not.toContain('Draw parcel outlines'); // the row shows the subject already
    expect(card.textContent).toContain('No files changed');
    await user.keyboard('{Escape}');
    card = document.querySelector('.commit-card') as HTMLElement;
    expect(card.classList.contains('commit-card-leaving')).toBe(true);
    endFade(card);
    expect(document.querySelector('.commit-card')).toBeNull();
    // Screen readers get the same facts from the row itself.
    expect(side!.textContent).toMatch(/Other Person, 30 min ago, No files changed/);
  });

  it('says plainly when the folder cannot be found', async () => {
    await renderTab(reader, [{ name: 'old', localPath: '/work/gone' }]);
    const item = await screen.findByRole('listitem', { name: 'old' });
    await within(item).findByText('Folder not found');
    expect(within(item).getByText('There is no folder at that path on this computer.')).toBeTruthy();
  });

  it('explains that this build cannot run Git, and still lists the links', async () => {
    await renderTab(null, [{ name: 'web', localPath: '/work/atlas-web' }]);
    await waitFor(() => expect(screen.getByText(/This build cannot run Git/)).toBeTruthy());
    const item = screen.getByRole('listitem', { name: 'web' });
    expect(within(item).getByText('/work/atlas-web')).toBeTruthy();
    await within(item).findByText('Not read');
    expect(screen.queryByRole('button', { name: /Read again/ })).toBeNull();
  });
});
