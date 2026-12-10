// The page side of reading repositories with Git, against a stand-in dev server, and the
// stand-in's repositoryStatus.

import { describe, expect, it } from 'vitest';
import { folderStatus, openGitReader, type FolderStatus, type GitReader } from './gitReader';
import { MemoryClient } from './memoryClient';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

describe('openGitReader', () => {
  it('is null without a dev server, or when it does not offer Git', async () => {
    expect(await openGitReader(async () => Promise.reject(new TypeError('offline')))).toBeNull();
    expect(await openGitReader(async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }))).toBeNull();
    expect(await openGitReader(async () => json({ error: 'no' }, 404))).toBeNull();
  });

  it('sends the folder in the body with the store header, and fills in what the server leaves out', async () => {
    const sent: RequestInit[] = [];
    const reader = await openGitReader(async (_url, init) => {
      sent.push(init ?? {});
      if (init?.method === 'POST') return json({ state: 'missing', checkedAt: 5, message: 'There is no folder at that path on this computer.' });
      return json({ gitVersion: '2.56.1' });
    });
    expect(reader?.gitVersion).toBe('2.56.1');
    const found = await reader!.read('C:\\work\\atlas');
    expect(found).toEqual(folderStatus({ state: 'missing', checkedAt: 5, message: 'There is no folder at that path on this computer.' }));
    const post = sent[1]!;
    expect(JSON.parse(post.body as string)).toEqual({ path: 'C:\\work\\atlas' });
    expect((post.headers as Record<string, string>)['x-prodometer-store']).toBe('1');
  });

  it('answers with an error state, not a failure, when the server fails or stops', async () => {
    let up = true;
    const reader = await openGitReader(async (_url, init) => {
      if (init?.method !== 'POST') return json({ gitVersion: null });
      if (!up) throw new TypeError('offline');
      return json({ error: 'Too large.' }, 500);
    }, () => 9);
    expect(reader?.gitVersion).toBeNull();
    expect(await reader!.read('/x')).toMatchObject({ state: 'error', message: 'Too large.', checkedAt: 9 });
    up = false;
    expect(await reader!.read('/x')).toMatchObject({ state: 'error', message: expect.stringMatching(/did not answer/) });
  });
});

describe('repositoryStatus', () => {
  const ok: FolderStatus = folderStatus({
    state: 'ok', checkedAt: 1, root: '/work/atlas', branch: 'main', headHash: 'a'.repeat(40),
    changes: { staged: 0, unstaged: 2, untracked: 1, conflicted: 0 },
    recentCommits: [{ hash: 'a'.repeat(40), shortHash: 'aaaaaaa', parents: [], subject: 'Start', body: '', author: 'Test Person', committedAt: 1, filesChanged: 1, insertions: 1, deletions: 0 }],
  });

  async function setUp(git: GitReader | null) {
    const client = new MemoryClient({ git, now: () => 42 });
    const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
    return { client, project };
  }

  it('reads the linked folder through the reader and says Git can be read', async () => {
    const asked: string[] = [];
    const { client, project } = await setUp({ gitVersion: '2.56.1', read: async (path) => (asked.push(path), ok) });
    const repository = await client.addRepository(project.id, { name: 'web', localPath: '/work/atlas' });
    expect(await client.repositoryStatus(repository.id)).toEqual({ repositoryId: repository.id, ...ok });
    expect(asked).toEqual(['/work/atlas']);
    expect((await client.capabilities()).localGit).toBe(true);
  });

  it('says why when there is no folder or no reader, without asking Git', async () => {
    const asked: string[] = [];
    const withReader = await setUp({ gitVersion: '2.56.1', read: async (path) => (asked.push(path), ok) });
    const remoteOnly = await withReader.client.addRepository(withReader.project.id, { name: 'api', remoteUrl: 'https://example.invalid/api.git' });
    expect(await withReader.client.repositoryStatus(remoteOnly.id)).toMatchObject({ state: 'no_folder', checkedAt: 42, recentCommits: [] });
    expect(asked).toEqual([]);

    const without = await setUp(null);
    const linked = await without.client.addRepository(without.project.id, { name: 'web', localPath: '/work/atlas' });
    expect(await without.client.repositoryStatus(linked.id)).toMatchObject({ state: 'unavailable', message: expect.stringMatching(/cannot run Git/) });
    expect((await without.client.capabilities()).localGit).toBe(false);
  });

  it('refuses an unknown repository', async () => {
    const { client } = await setUp(null);
    await expect(client.repositoryStatus('nope')).rejects.toMatchObject({ code: 'not_found' });
  });
});
