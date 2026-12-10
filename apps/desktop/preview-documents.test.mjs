// @vitest-environment node
// Repository documents through the dev server, against real temporary folders.

import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkRelativePath, createDocumentsHandler, decode, encode, hashOf } from './preview-documents.mjs';

const WORKSPACE = 'ws-1';
const REPO = 'repo-1';
let dataDir;
let repo;
let outside;

async function saveWorkspace(repositories) {
  await writeFile(join(dataDir, `prodometer.workspace.v1.${WORKSPACE}.json`), JSON.stringify({ repositories }));
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'prodometer-data-'));
  repo = await mkdtemp(join(tmpdir(), 'prodometer-repo-'));
  outside = await mkdtemp(join(tmpdir(), 'prodometer-outside-'));
  await mkdir(join(repo, '.git'));
  await mkdir(join(repo, 'docs', 'adr'), { recursive: true });
  await mkdir(join(repo, 'node_modules', 'pkg'), { recursive: true });
  await writeFile(join(repo, 'CLAUDE.md'), '# Rules\r\n\r\nBe careful.\r\n');
  await writeFile(join(repo, 'README.md'), '\uFEFF# Readme\n');
  await writeFile(join(repo, 'docs', 'overview.md'), 'Overview\n');
  await writeFile(join(repo, 'docs', 'adr', '0001.md'), 'ADR\n');
  await writeFile(join(repo, 'docs', 'notes.txt'), 'not markdown');
  await writeFile(join(repo, 'node_modules', 'pkg', 'README.md'), 'dependency');
  await writeFile(join(repo, '.git', 'description.md'), 'git internals');
  await writeFile(join(outside, 'secret.md'), 'outside the repository');
  await saveWorkspace([{ id: REPO, localPath: repo }]);
});

afterEach(async () => {
  await Promise.all([dataDir, repo, outside].map((d) => rm(d, { recursive: true, force: true })));
});

const HEADERS = { host: '127.0.0.1:5174', 'x-prodometer-store': '1' };

async function call(method, query, { body = '', headers = HEADERS, base } = {}) {
  const req = Readable.from(body ? [Buffer.from(body)] : []);
  const params = new URLSearchParams({ workspace: WORKSPACE, repository: REPO, ...query });
  Object.assign(req, { method, url: `/?${params}`, headers: base === undefined ? headers : { ...headers, 'x-prodometer-base': base } });
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    end(text) {
      this.body = text;
    },
  };
  await createDocumentsHandler(dataDir)(req, res);
  return { status: res.statusCode, json: JSON.parse(res.body) };
}

describe('repository documents', () => {
  it('lists Markdown files, skipping .git, dependencies and other files', async () => {
    const { status, json } = await call('GET', {});
    expect(status).toBe(200);
    expect(json.files.map((f) => f.path)).toEqual(['CLAUDE.md', 'docs/adr/0001.md', 'docs/overview.md', 'README.md']);
    const claude = json.files.find((f) => f.path === 'CLAUDE.md');
    expect(claude.hash).toBe(hashOf(await readFile(join(repo, 'CLAUDE.md'))));
  });

  it('reads a file as LF text without its byte-order mark, with the hash of the bytes on disk', async () => {
    const claude = await call('GET', { path: 'CLAUDE.md' });
    expect(claude.json).toMatchObject({ path: 'CLAUDE.md', content: '# Rules\n\nBe careful.\n', lineEndings: 'crlf' });
    expect(claude.json.hash).toBe(hashOf(await readFile(join(repo, 'CLAUDE.md'))));
    expect((await call('GET', { path: 'README.md' })).json.content).toBe('# Readme\n');
  });

  it('writes the file, keeping its CRLF line endings, and leaves no temporary file', async () => {
    const before = await call('GET', { path: 'CLAUDE.md' });
    const saved = await call('PUT', { path: 'CLAUDE.md' }, { body: '# Rules\n\nBe very careful.\n', base: before.json.hash });
    expect(saved.status).toBe(200);
    const bytes = await readFile(join(repo, 'CLAUDE.md'));
    expect(bytes.toString('utf8')).toBe('# Rules\r\n\r\nBe very careful.\r\n');
    expect(saved.json.hash).toBe(hashOf(bytes));
    expect((await readdir(repo)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('keeps a byte-order mark and LF endings', async () => {
    const before = await call('GET', { path: 'README.md' });
    await call('PUT', { path: 'README.md' }, { body: '# Readme\nMore.\n', base: before.json.hash });
    expect(await readFile(join(repo, 'README.md'), 'utf8')).toBe('\uFEFF# Readme\nMore.\n');
  });

  it('refuses a write based on an older version and returns the current text', async () => {
    const before = await call('GET', { path: 'docs/overview.md' });
    await writeFile(join(repo, 'docs', 'overview.md'), 'Changed by someone else\n');
    const refused = await call('PUT', { path: 'docs/overview.md' }, { body: 'Mine\n', base: before.json.hash });
    expect(refused.status).toBe(409);
    expect(refused.json.current.content).toBe('Changed by someone else\n');
    expect(await readFile(join(repo, 'docs', 'overview.md'), 'utf8')).toBe('Changed by someone else\n');
  });

  it('refuses a write without a base hash', async () => {
    expect((await call('PUT', { path: 'CLAUDE.md' }, { body: 'x' })).status).toBe(400);
  });

  it('refuses paths that are absolute, climb out, or are not Markdown', async () => {
    for (const path of ['../secret.md', 'docs/../../secret.md', join(outside, 'secret.md'), 'C:/secret.md', '/etc/x.md', 'docs/notes.txt', '', 'docs//overview.md']) {
      const { status } = await call('GET', { path });
      expect(status, path).toBe(400);
    }
    expect(() => checkRelativePath('docs\\overview.md')).not.toThrow();
  });

  it('never creates a file', async () => {
    const { status } = await call('PUT', { path: 'NEW.md' }, { body: 'x', base: 'none' });
    expect(status).toBe(404);
    expect((await readdir(repo)).includes('NEW.md')).toBe(false);
  });

  it('refuses a link that leads outside the repository', async (context) => {
    try {
      await symlink(join(outside, 'secret.md'), join(repo, 'docs', 'link.md'), 'file');
    } catch {
      context.skip(); // Creating links needs Developer Mode or administrator rights on Windows.
    }
    expect((await call('GET', { path: 'docs/link.md' })).status).toBe(403);
    expect((await call('GET', {})).json.files.map((f) => f.path)).not.toContain('docs/link.md');
  });

  it('opens only folders that are linked repositories with .git', async () => {
    await saveWorkspace([{ id: REPO, localPath: outside }]);
    expect((await call('GET', {})).status).toBe(409);
    await saveWorkspace([{ id: REPO, localPath: null, remoteUrl: 'https://example.com/r.git' }]);
    expect((await call('GET', {})).status).toBe(409);
    await saveWorkspace([]);
    expect((await call('GET', {})).status).toBe(404);
    expect((await call('GET', { workspace: '../x' })).status).toBe(400);
  });

  it('says it is available when asked nothing', async () => {
    const req = Readable.from([]);
    Object.assign(req, { method: 'GET', url: '/', headers: HEADERS });
    const res = { statusCode: 0, body: '', setHeader() {}, end(text) { this.body = text; } };
    await createDocumentsHandler(dataDir)(req, res);
    expect([res.statusCode, JSON.parse(res.body)]).toEqual([200, { available: true }]);
  });

  it('answers only the page it serves', async () => {
    expect((await call('GET', {}, { headers: { host: 'evil.example', 'x-prodometer-store': '1' } })).status).toBe(403);
    expect((await call('GET', {}, { headers: { host: '127.0.0.1:5174' } })).status).toBe(403);
    expect((await call('GET', {}, { headers: { ...HEADERS, origin: 'http://evil.example' } })).status).toBe(403);
  });
});

describe('line endings', () => {
  it('round-trips CRLF, LF and a byte-order mark', () => {
    for (const raw of ['a\r\nb\r\n', 'a\nb\n', '\uFEFFa\r\nb']) {
      const decoded = decode(Buffer.from(raw, 'utf8'));
      expect(decoded.text.includes('\r')).toBe(false);
      expect(encode(decoded.text, decoded).toString('utf8')).toBe(raw);
    }
  });
});
