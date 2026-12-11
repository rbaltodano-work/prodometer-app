// The Repositories tab against the stand-in, with a stand-in Git reader.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ClientProvider, useLoad } from '../../app/client';
import type { Id, RepositoryCommit } from '../../domain/types';
import { folderDiff, type DiffReader } from '../../services/memory/diffReader';
import type { FolderPicker } from '../../services/memory/folderPicker';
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

async function renderTab(git: GitReader | null, links: { name: string; localPath: string }[] = [], folders: FolderPicker | null = null, diffs: DiffReader | null = null) {
  const client = new MemoryClient({ git, folders, diffs });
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

    await user.type(await screen.findByLabelText(/^Name/), 'web');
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

  it('shows the branch and staged changes against the upstream branch, one file at a time', async () => {
    const user = userEvent.setup();
    const diffs: DiffReader = {
      diff: async () =>
        folderDiff({
          state: 'ok', checkedAt: NOW, base: 'origin/feature/parcels', baseHash: 'c'.repeat(40), fetchedAt: NOW - 3 * 3_600_000, unstaged: 2, untracked: 1,
          files: [
            {
              path: 'src/legend.ts', oldPath: null, change: 'modified', binary: false, insertions: 1, deletions: 1, truncated: false,
              hunks: [{ header: '@@ -1,2 +1,2 @@', lines: [
                { kind: 'context', text: 'export const legend = {', oldLine: 1, newLine: 1 },
                { kind: 'removed', text: '  title: "Parcels",', oldLine: 2, newLine: null },
                { kind: 'added', text: '  title: "Parcel outlines",', oldLine: null, newLine: 2 },
              ] }],
            },
            { path: 'map.png', oldPath: null, change: 'added', binary: true, insertions: 0, deletions: 0, truncated: false, hunks: [] },
          ],
        }),
    };
    await renderTab(reader, [{ name: 'web', localPath: '/work/atlas-web' }], null, diffs);
    const item = await screen.findByRole('listitem', { name: 'web' });
    const show = await within(item).findByRole('button', { name: 'Show changes' });
    expect(show.getAttribute('aria-expanded')).toBe('false');
    await user.click(show);

    const diff = await within(item).findByLabelText('Changes: not pushed against origin/feature/parcels');
    expect(diff.textContent).toMatch(/as of your last fetch, 3 h ago/);
    expect(diff.textContent).toMatch(/Not included: 2 changed files not staged and 1 new file Git does not track/);
    // The other comparisons are offered, and the commit picker lists the recent commits.
    expect(within(diff).getByRole('radio', { name: 'Uncommitted' })).toBeTruthy();
    expect(within(diff).getByRole('radio', { name: 'This branch' })).toBeTruthy();
    expect(diff.textContent).toMatch(/2 files/);
    // A file's lines are drawn only once it is opened.
    expect(within(diff).queryByText('title: "Parcel outlines",', { exact: false })).toBeNull();
    await user.click(within(diff).getByText('src/legend.ts'));
    expect(await within(diff).findByText('title: "Parcel outlines",', { exact: false })).toBeTruthy();
    await user.click(within(diff).getByText('map.png'));
    expect(await within(diff).findByText(/binary file\. Its contents are not shown/i)).toBeTruthy();

    await user.click(within(item).getByRole('button', { name: 'Hide changes' }));
    expect(within(item).queryByLabelText(/^Changes/)).toBeNull();
  });

  it('offers no comparison without a diff reader', async () => {
    await renderTab(reader, [{ name: 'web', localPath: '/work/atlas-web' }]);
    const item = await screen.findByRole('listitem', { name: 'web' });
    await within(item).findByText('feature/parcels');
    expect(within(item).queryByRole('button', { name: /Show changes/ })).toBeNull();
  });

  it('links from a pasted GitHub address alone: the name fills in and the address is tidied', async () => {
    const user = userEvent.setup();
    await renderTab(null);
    const link = await screen.findByLabelText(/^GitHub link/);
    await user.click(link);
    await user.paste('https://github.com/example-org/atlas-web.git');
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe('atlas-web');
    await user.tab();
    expect((link as HTMLInputElement).value).toBe('https://github.com/example-org/atlas-web');

    await user.click(screen.getByRole('button', { name: 'Link repository' }));
    const item = await screen.findByRole('listitem', { name: 'atlas-web' });
    expect(within(item).getByText('https://github.com/example-org/atlas-web')).toBeTruthy();
  });

  it('keeps a name the person typed when a link is pasted', async () => {
    const user = userEvent.setup();
    await renderTab(null);
    await user.type(await screen.findByLabelText(/^Name/), 'Web app');
    await user.click(screen.getByLabelText(/^GitHub link/));
    await user.paste('git@github.com:example-org/atlas-web.git');
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe('Web app');
  });

  it('has no Browse button without a folder window, and fills the folder and name from one when there is', async () => {
    await renderTab(null);
    await screen.findByLabelText(/^Folder on this computer/);
    expect(screen.queryByRole('button', { name: /Browse/ })).toBeNull();
    cleanup();

    const user = userEvent.setup();
    const starts: (string | undefined)[] = [];
    const answers: (string | null)[] = [null, 'C:\\work\\atlas-web'];
    await renderTab(null, [], { pick: async (start) => (starts.push(start), answers.shift() ?? null) });
    const browse = await screen.findByRole('button', { name: /Browse/ });
    await user.click(browse);
    await waitFor(() => expect(starts).toEqual([undefined]));
    expect((screen.getByLabelText(/^Folder on this computer/) as HTMLInputElement).value).toBe(''); // cancelled: nothing changes

    await user.click(browse);
    await waitFor(() => expect((screen.getByLabelText(/^Folder on this computer/) as HTMLInputElement).value).toBe('C:\\work\\atlas-web'));
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe('atlas-web');
  });
});
