// The page side of the diff against the upstream branch, against a stand-in dev server, and
// the stand-in's repositoryDiff.

import { describe, expect, it } from 'vitest';
import { folderDiff, openDiffReader, type DiffReader } from './diffReader';
import { MemoryClient } from './memoryClient';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

describe('openDiffReader', () => {
  it('is null without a dev server, or when it does not offer the diff', async () => {
    expect(await openDiffReader(undefined, async () => Promise.reject(new TypeError('offline')))).toBeNull();
    expect(await openDiffReader(undefined, async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }))).toBeNull();
    expect(await openDiffReader(undefined, async () => json({}, 404))).toBeNull();
  });

  it('saves first, names the workspace and repository (never a folder), and fills in what the server leaves out', async () => {
    const urls: string[] = [];
    let saved = 0;
    const reader = await openDiffReader(
      async () => (saved += 1),
      async (url, init) => {
        urls.push(String(url));
        expect((init?.headers as Record<string, string>)['x-prodometer-store']).toBe('1');
        return String(url).includes('?') ? json({ state: 'no_upstream', checkedAt: 3, message: 'No upstream.' }) : json({ available: true });
      },
    );
    expect(await reader!.diff('ws-1', 'repo-1')).toEqual(folderDiff({ state: 'no_upstream', checkedAt: 3, message: 'No upstream.' }));
    expect(saved).toBe(1);
    expect(urls[1]).toBe('/__prodometer/git-diff?workspace=ws-1&repository=repo-1&source=upstream');
    await reader!.diff('ws-1', 'repo-1', { source: 'commit', commit: 'abc1234', ignoreWhitespace: true });
    expect(urls[2]).toBe('/__prodometer/git-diff?workspace=ws-1&repository=repo-1&source=commit&commit=abc1234&ignoreWhitespace=1');
  });

  it('answers with an error state, not a failure, when the server refuses or stops', async () => {
    let up = true;
    const reader = await openDiffReader(undefined, async (url) => {
      if (!String(url).includes('?')) return json({ available: true });
      if (!up) throw new TypeError('offline');
      return json({ error: 'That repository is not linked to any project in this workspace.' }, 404);
    }, () => 9);
    expect(await reader!.diff('ws', 'r')).toMatchObject({ state: 'error', checkedAt: 9, message: expect.stringMatching(/not linked/) });
    up = false;
    expect(await reader!.diff('ws', 'r')).toMatchObject({ state: 'error', message: expect.stringMatching(/did not answer/) });
  });
});

describe('repositoryDiff', () => {
  it('asks the reader for the active workspace and says the diff is available', async () => {
    const asked: string[][] = [];
    const diffs: DiffReader = { diff: async (ws, repo, request) => (asked.push([ws, repo, request?.source ?? '']), folderDiff({ state: 'ok', checkedAt: 1, base: 'origin/main' })) };
    const client = new MemoryClient({ diffs });
    const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
    const repository = await client.addRepository(project.id, { name: 'web', localPath: '/work/atlas-web' });
    expect((await client.capabilities()).repositoryDiff).toBe(true);
    expect(await client.repositoryDiff(repository.id)).toMatchObject({ repositoryId: repository.id, state: 'ok', base: 'origin/main' });
    expect(asked).toEqual([[(await client.listWorkspaces()).activeId, repository.id, 'upstream']]);
    await client.repositoryDiff(repository.id, { source: 'branch' });
    expect(asked[1]![2]).toBe('branch');
    await expect(client.repositoryDiff(repository.id, { source: 'commit', commit: '--x' })).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('says why without a folder or a reader', async () => {
    const client = new MemoryClient({ now: () => 5 });
    const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
    const remote = await client.addRepository(project.id, { name: 'api', remoteUrl: 'https://github.com/example-org/atlas-api' });
    const local = await client.addRepository(project.id, { name: 'web', localPath: '/work/atlas-web' });
    expect((await client.capabilities()).repositoryDiff).toBe(false);
    expect(await client.repositoryDiff(remote.id)).toMatchObject({ state: 'no_folder', checkedAt: 5 });
    expect(await client.repositoryDiff(local.id)).toMatchObject({ state: 'unavailable', message: expect.stringMatching(/cannot run Git/) });
  });
});
