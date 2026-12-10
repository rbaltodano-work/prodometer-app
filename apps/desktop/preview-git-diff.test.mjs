// @vitest-environment node
// The dev server's diff against the upstream branch, against real repositories in a
// temporary folder. The "remote" is another folder on this computer; nothing uses the network.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDiffHandler, diffArguments, parseDiff, readDiff, unquotePath } from './preview-git.mjs';

let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'prodometer-diff-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

// Fictional identity, given per command so the machine's own Git config is not needed.
const run = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=Test Person', '-c', 'user.email=test@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: 'pipe' }).toString();

/** A repository with one commit, cloned to a second folder that tracks it as origin/main. */
async function cloned() {
  const origin = join(dir, 'origin');
  await mkdir(origin);
  run(origin, 'init', '--quiet');
  await writeFile(join(origin, 'notes.txt'), 'one\ntwo\nthree\n');
  await writeFile(join(origin, 'old-name.txt'), 'kept the same\nacross a rename\nso Git sees it\n');
  run(origin, 'add', '.');
  run(origin, 'commit', '--quiet', '-m', 'Start');
  const local = join(dir, 'local');
  run(dir, 'clone', '--quiet', origin, local);
  run(local, 'config', 'core.autocrlf', 'false');
  return local;
}

const HEADERS = { host: '127.0.0.1:5174', 'x-prodometer-store': '1' };

async function call(handler, url, headers = HEADERS) {
  const req = Readable.from([]);
  Object.assign(req, { method: 'GET', url, headers });
  const res = { statusCode: 0, body: '', setHeader() {}, end(text) { this.body = text; } };
  await handler(req, res);
  return { status: res.statusCode, json: JSON.parse(res.body) };
}

describe('readDiff', () => {
  it('shows commits not pushed and staged changes, and leaves out unstaged and untracked files', async () => {
    const local = await cloned();
    await writeFile(join(local, 'notes.txt'), 'one\n2\nthree\n');
    run(local, 'commit', '--quiet', '-am', 'Change a line');
    await writeFile(join(local, 'added.txt'), 'new\n');
    run(local, 'add', 'added.txt');
    run(local, 'mv', 'old-name.txt', 'new-name.txt');
    await writeFile(join(local, 'not-staged.txt'), 'untracked\n');

    const found = await readDiff(local, 7);
    expect(found).toMatchObject({ state: 'ok', checkedAt: 7, base: 'origin/main', fetchedAt: null, untracked: 1, omittedFiles: 0 });
    const byPath = Object.fromEntries(found.files.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual(['added.txt', 'new-name.txt', 'notes.txt']);
    expect(byPath['added.txt']).toMatchObject({ change: 'added', insertions: 1, deletions: 0, oldPath: null });
    expect(byPath['new-name.txt']).toMatchObject({ change: 'renamed', oldPath: 'old-name.txt' });
    const notes = byPath['notes.txt'];
    expect(notes).toMatchObject({ change: 'modified', insertions: 1, deletions: 1 });
    expect(notes.hunks[0].lines).toEqual([
      { kind: 'context', text: 'one', oldLine: 1, newLine: 1 },
      { kind: 'removed', text: 'two', oldLine: 2, newLine: null },
      { kind: 'added', text: '2', oldLine: null, newLine: 2 },
      { kind: 'context', text: 'three', oldLine: 3, newLine: 3 },
    ]);
  });

  it('runs no external diff program and no text converter the repository names', async () => {
    const local = await cloned();
    const marker = join(dir, 'ran.txt').replaceAll('\\', '/');
    const script = join(dir, 'tool.sh');
    await writeFile(script, `#!/bin/sh\necho ran > "${marker}"\necho converted\n`, { mode: 0o755 });
    const tool = `sh "${script.replaceAll('\\', '/')}"`;
    run(local, 'config', 'diff.external', tool);
    run(local, 'config', 'diff.conv.textconv', tool);
    run(local, 'config', 'diff.conv.command', tool);
    await writeFile(join(local, '.git', 'info', 'attributes'), '*.txt diff=conv\n');
    await writeFile(join(local, 'notes.txt'), 'changed\n');
    run(local, 'add', 'notes.txt');

    const found = await readDiff(local);
    expect(found.state).toBe('ok');
    expect(found.files[0].hunks[0].lines.some((l) => l.text === 'changed')).toBe(true);
    expect(existsSync(marker)).toBe(false);

    // The control: a plain `git diff` in the same repository does run the tool, so the test
    // above would have caught it.
    run(local, 'diff', '--cached', 'origin/main');
    expect(existsSync(marker)).toBe(true);
  });

  it('names a binary file without showing it', async () => {
    const local = await cloned();
    await writeFile(join(local, 'image.bin'), Buffer.from([0, 1, 2, 0, 255, 0]));
    run(local, 'add', 'image.bin');
    const found = await readDiff(local);
    expect(found.files).toEqual([expect.objectContaining({ path: 'image.bin', binary: true, hunks: [] })]);
  });

  it('says there is nothing to compare with when the branch tracks no remote branch', async () => {
    const alone = join(dir, 'alone');
    await mkdir(alone);
    run(alone, 'init', '--quiet');
    await writeFile(join(alone, 'a.txt'), 'a\n');
    run(alone, 'add', '.');
    run(alone, 'commit', '--quiet', '-m', 'Start');
    const found = await readDiff(alone);
    expect(found).toMatchObject({ state: 'no_upstream', files: [], message: expect.stringMatching(/does not track a branch/) });
  });

  it('finds no differences when the branch matches its upstream', async () => {
    const found = await readDiff(await cloned());
    expect(found).toMatchObject({ state: 'ok', files: [], unstaged: 0, untracked: 0 });
  });
});

describe('diffArguments', () => {
  it('compares the index with the upstream commit, with only Git’s own diff', () => {
    const args = diffArguments('a'.repeat(40));
    expect(args).toEqual(expect.arrayContaining(['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color']));
    expect(args.at(-2)).toBe('a'.repeat(40));
    expect(args.at(-1)).toBe('--');
  });
});

describe('parseDiff', () => {
  const patch = (name, count) =>
    [`diff --git a/${name} b/${name}`, 'index 1..2 100644', `--- a/${name}`, `+++ b/${name}`, `@@ -0,0 +1,${count} @@`, ...Array.from({ length: count }, (_, i) => `+line ${i}`)].join('\n');

  it('keeps at most the line and file limits, but counts everything', () => {
    const { files, omittedFiles } = parseDiff([patch('a.txt', 10), patch('b.txt', 10), patch('c.txt', 10)].join('\n'), { maxFiles: 2, maxLines: 12, maxFileLines: 8 });
    expect(files.map((f) => f.path)).toEqual(['a.txt', 'b.txt']);
    expect(omittedFiles).toBe(1);
    expect(files[0]).toMatchObject({ insertions: 10, truncated: true });
    expect(files[0].hunks[0].lines).toHaveLength(8);
    expect(files[1].hunks[0].lines).toHaveLength(4);
    expect(files[1].truncated).toBe(true);
  });

  it('reads quoted paths and ignores Windows line endings', () => {
    const { files } = parseDiff(['diff --git "a/tab\\there.txt" "b/tab\\there.txt"', '--- "a/tab\\there.txt"', '+++ "b/tab\\there.txt"', '@@ -1 +1 @@', '-x\r', '+y\r'].join('\n'));
    expect(files[0].path).toBe('tab\there.txt');
    expect(files[0].hunks[0].lines.map((l) => l.text)).toEqual(['x', 'y']);
  });

  it('unquotes octal escapes as UTF-8', () => {
    expect(unquotePath('"caf\\303\\251.md"')).toBe('café.md');
    expect(unquotePath('plain.md')).toBe('plain.md');
  });
});

describe('createDiffHandler', () => {
  async function dataDirWith(repositories) {
    const dataDir = join(dir, 'data');
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, 'prodometer.workspace.v1.ws-1.json'), JSON.stringify({ repositories }));
    return dataDir;
  }

  it('compares only a linked repository, found in the saved data', async () => {
    const local = await cloned();
    const roots = [];
    const handler = createDiffHandler(await dataDirWith([{ id: 'repo-1', localPath: local }]), async (root) => (roots.push(root), { state: 'ok' }));
    expect(await call(handler, '/?workspace=ws-1&repository=repo-1')).toEqual({ status: 200, json: { state: 'ok' } });
    expect(roots).toHaveLength(1);
    expect((await call(handler, '/?workspace=ws-1&repository=repo-2')).status).toBe(404);
    expect((await call(handler, '/?workspace=ws-1&repository=../x')).status).toBe(400);
    expect(roots).toHaveLength(1);
  });

  it('refuses a request without the store header or from another host', async () => {
    const handler = createDiffHandler(await dataDirWith([]));
    expect((await call(handler, '/', { host: '127.0.0.1:5174' })).status).toBe(403);
    expect((await call(handler, '/', { ...HEADERS, host: 'example.invalid' })).status).toBe(403);
    expect(await call(handler, '/')).toEqual({ status: 200, json: { available: true } });
  });
});
