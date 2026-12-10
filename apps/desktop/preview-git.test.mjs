// @vitest-environment node
// The dev server's Git reader, against real repositories in a temporary folder.

import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createGitHandler, gitVersion, parseStatus, readRepository, withoutCredentials } from './preview-git.mjs';

let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'prodometer-git-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

// Fictional identity, given per command so the machine's own Git config is not needed.
const run = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=Test Person', '-c', 'user.email=test@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe' }).toString();

async function repository(name = 'atlas') {
  const root = join(dir, name);
  await mkdir(root);
  run(root, 'init', '--quiet');
  return root;
}

async function commit(root, file, text, message) {
  await writeFile(join(root, file), text);
  run(root, 'add', file);
  run(root, 'commit', '--quiet', '-m', message);
}

const HEADERS = { host: '127.0.0.1:5174', 'x-prodometer-store': '1' };

async function call(handler, { method = 'POST', body = '', headers = HEADERS } = {}) {
  const req = Readable.from(body ? [Buffer.from(body)] : []);
  Object.assign(req, { method, url: '/', headers });
  const res = {
    statusCode: 0,
    body: '',
    setHeader() {},
    end(text) {
      this.body = text;
    },
  };
  await handler(req, res);
  return { status: res.statusCode, json: JSON.parse(res.body) };
}

describe('readRepository', () => {
  it('reads the branch, recent commits and uncommitted changes', async () => {
    const root = await repository();
    await commit(root, 'a.txt', 'one\n', 'Add the first file');
    await commit(root, 'b.txt', 'two\n', 'Add the second file');
    await writeFile(join(root, 'a.txt'), 'changed\n');
    await writeFile(join(root, 'b.txt'), 'staged\n');
    run(root, 'add', 'b.txt');
    await writeFile(join(root, 'new.txt'), 'new\n');

    const found = await readRepository(root, 1_000);
    expect(found.state).toBe('ok');
    expect(found.checkedAt).toBe(1_000);
    expect(found.branch).toBe('main');
    expect(found.headHash).toMatch(/^[0-9a-f]{40}$/);
    expect(found.upstream).toBeNull();
    expect(found.changes).toEqual({ staged: 1, unstaged: 1, untracked: 1, conflicted: 0 });
    expect(found.recentCommits.map((c) => c.subject)).toEqual(['Add the second file', 'Add the first file']);
    expect(found.recentCommits[0]).toMatchObject({ author: 'Test Person', shortHash: found.headHash.slice(0, 7) });
    expect(found.recentCommits[0].committedAt).toBeGreaterThan(0);
  });

  it('reads parents, the message body and changed lines, with a merge counted against its first parent', async () => {
    const root = await repository();
    await commit(root, 'a.txt', 'one\ntwo\n', 'Start');
    run(root, 'checkout', '--quiet', '-b', 'side');
    await writeFile(join(root, 'b.txt'), 'x\ny\nz\n');
    run(root, 'add', 'b.txt');
    run(root, 'commit', '--quiet', '-m', 'Add b', '-m', 'Explains why b exists.');
    run(root, 'checkout', '--quiet', 'main');
    await commit(root, 'a.txt', 'one\n', 'Trim a');
    run(root, 'merge', '--quiet', '--no-ff', '-m', 'Merge side', 'side');

    const { recentCommits: commits } = await readRepository(root);
    expect(commits.map((c) => c.subject)).toEqual(['Merge side', 'Add b', 'Trim a', 'Start']);
    const [merge, addB, trimA, start] = commits;
    expect(merge.parents).toEqual([trimA.hash, addB.hash]);
    expect(merge).toMatchObject({ filesChanged: 1, insertions: 3, deletions: 0 });
    expect(addB).toMatchObject({ parents: [start.hash], body: 'Explains why b exists.', filesChanged: 1, insertions: 3, deletions: 0 });
    expect(trimA).toMatchObject({ body: '', filesChanged: 1, insertions: 0, deletions: 1 });
    expect(start.parents).toEqual([]);
  });

  it('reads a repository with no commits yet', async () => {
    const root = await repository();
    const found = await readRepository(root);
    expect(found).toMatchObject({ state: 'ok', branch: 'main', headHash: null, recentCommits: [] });
  });

  it('reads a subfolder of a repository and names the repository root', async () => {
    const root = await repository();
    await commit(root, 'a.txt', 'one\n', 'Start');
    await mkdir(join(root, 'docs'));
    const found = await readRepository(join(root, 'docs'));
    expect(found.state).toBe('ok');
    // realpath: the temporary folder may be given in its short 8.3 form on Windows.
    expect(found.root.toLowerCase()).toBe(realpathSync.native(root).toLowerCase());
  });

  it('reports the remote without credentials, and the upstream with ahead and behind counts', async () => {
    const origin = await repository('origin');
    await commit(origin, 'a.txt', 'one\n', 'Start');
    const clone = join(dir, 'clone');
    run(dir, 'clone', '--quiet', origin, clone);
    await commit(clone, 'b.txt', 'two\n', 'Local work');
    run(clone, 'remote', 'set-url', 'origin', 'https://someone:secret-token@example.invalid/atlas.git');

    const found = await readRepository(clone);
    expect(found.upstream).toEqual({ name: 'origin/main', ahead: 1, behind: 0 });
    expect(found.defaultBranch).toBe('main');
    expect(found.remoteUrl).toBe('https://example.invalid/atlas.git');
    expect(JSON.stringify(found)).not.toContain('secret-token');
  });

  it('says plainly when the folder is missing or not a repository', async () => {
    expect((await readRepository(join(dir, 'nowhere'))).state).toBe('missing');
    expect((await readRepository('relative/path')).state).toBe('missing');
    await writeFile(join(dir, 'file.txt'), 'x');
    expect((await readRepository(join(dir, 'file.txt'))).state).toBe('missing');
    await mkdir(join(dir, 'plain'));
    // GIT_CEILING_DIRECTORIES stops Git looking above the temporary folder, in case it
    // sits inside some other repository.
    process.env.GIT_CEILING_DIRECTORIES = dir;
    try {
      expect(await readRepository(join(dir, 'plain'))).toMatchObject({ state: 'not_repository', message: expect.stringMatching(/not inside a Git repository/) });
    } finally {
      delete process.env.GIT_CEILING_DIRECTORIES;
    }
  });

  it('never writes to the repository', async () => {
    const root = await repository();
    await commit(root, 'a.txt', 'one\n', 'Start');
    await writeFile(join(root, 'a.txt'), 'changed\n');
    const before = run(root, 'status', '--porcelain=v2', '--branch') + run(root, 'rev-parse', 'HEAD');
    await readRepository(root);
    expect(run(root, 'status', '--porcelain=v2', '--branch') + run(root, 'rev-parse', 'HEAD')).toBe(before);
  });
});

describe('parseStatus', () => {
  it('counts renames once and conflicts apart', () => {
    const output = [
      '# branch.oid 0123456789abcdef0123456789abcdef01234567',
      '# branch.head feature/x',
      '# branch.upstream origin/feature/x',
      '# branch.ab +2 -3',
      '2 R. N... 100644 100644 100644 aaaa bbbb R100 new name.txt',
      'old name.txt',
      'u UU N... 100644 100644 100644 100644 aaaa bbbb cccc both.txt',
      '? loose.txt',
      '',
    ].join('\0');
    expect(parseStatus(output)).toEqual({
      branch: 'feature/x', oid: '0123456789abcdef0123456789abcdef01234567', upstream: 'origin/feature/x', ahead: 2, behind: 3,
      staged: 1, unstaged: 0, untracked: 1, conflicted: 1,
    });
  });

  it('treats a detached head as no branch', () => {
    expect(parseStatus('# branch.oid abc\0# branch.head (detached)\0').branch).toBeNull();
  });
});

describe('withoutCredentials', () => {
  it('removes a user name and password and leaves other addresses alone', () => {
    expect(withoutCredentials('https://me:pw@example.invalid/a.git')).toBe('https://example.invalid/a.git');
    expect(withoutCredentials('git@example.invalid:team/a.git')).toBe('git@example.invalid:team/a.git');
    expect(withoutCredentials('https://example.invalid/a.git')).toBe('https://example.invalid/a.git');
    expect(withoutCredentials(null)).toBeNull();
  });
});

describe('git handler', () => {
  it('answers with what was found', async () => {
    const handler = createGitHandler(async (path) => ({ state: 'missing', path }));
    expect(await call(handler, { body: JSON.stringify({ path: 'C:\\x' }) })).toEqual({ status: 200, json: { state: 'missing', path: 'C:\\x' } });
  });

  it('says which Git is installed', async () => {
    expect(await call(createGitHandler(undefined, async () => '2.56.1'), { method: 'GET' })).toEqual({ status: 200, json: { gitVersion: '2.56.1' } });
    expect(await gitVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('refuses other hosts, other origins, missing headers, other methods and bad bodies', async () => {
    const handler = createGitHandler(async () => ({ state: 'ok' }));
    const body = JSON.stringify({ path: dir });
    expect((await call(handler, { body, headers: { ...HEADERS, host: 'example.invalid' } })).status).toBe(403);
    expect((await call(handler, { body, headers: { ...HEADERS, origin: 'https://example.invalid' } })).status).toBe(403);
    expect((await call(handler, { body, headers: { host: HEADERS.host } })).status).toBe(403);
    expect((await call(handler, { method: 'PUT' })).status).toBe(405);
    expect((await call(handler, { body: 'not json' })).status).toBe(400);
    expect((await call(handler, { body: '{}' })).status).toBe(400);
  });
});
