// Reads and writes Markdown documents in the repositories linked to a project, for the
// browser preview's Context tab.
//
// This is the preview's stand-in for the desktop app's repository-document access
// (docs/architecture.md, "Repository documents"; docs/security-model.md, "Confined file
// access"). The file on disk is the document: nothing is copied into Prodometer's data.
//
// What it may touch, checked on every request:
//   * Only a repository the user linked: the request names a workspace and a repository
//     id, never a folder. The folder is looked up in that workspace's saved data, and it
//     must be an existing folder holding `.git`, so a typo cannot open a whole drive.
//   * Only `.md` files inside that folder. The path is repository-relative; absolute
//     paths, drive letters and `..` are refused, and the real path (after following any
//     link) must still be inside the repository's real path.
//   * Only files that already exist. It never creates or deletes a file.
//   * At most MAX_FILE bytes.
// The same request checks as the data store apply (preview-store.mjs `refusal`).
//
// A write names the hash of the file it replaces (x-prodometer-base). If the file changed
// on disk since, nothing is written and the answer is 409 with the current text. Writes
// go to a temporary file beside the target and are renamed into place. The file's line
// endings (CRLF or LF) and a leading byte-order mark are kept, so saving from the browser,
// which always edits with LF, does not rewrite every line of a Windows file.

import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { outline } from './markdown-outline.mjs';
import { BASE_HEADER, defaultDataDir, refusal } from './preview-store.mjs';

export const DOCUMENTS_PATH = '/__prodometer/documents';
export const MAX_FILE = 4 * 1024 * 1024;
const MAX_FILES = 2000;
const MAX_DEPTH = 8;
const ID = /^[A-Za-z0-9-]{1,64}$/;

/** Folders never searched for documents: tool output, dependencies, caches, worktrees. */
export const SKIPPED_FOLDERS = new Set([
  '.git', 'node_modules', '.venv', 'venv', 'env', '__pycache__', '.pytest_cache', '.ruff_cache', '.mypy_cache', '.tox',
  'build', 'dist', 'out', 'target', 'coverage', '.coverage', '.next', '.nuxt', '.cache', '.turbo', '.parcel-cache',
  '.claude', '.idea', '.vscode', 'vendor',
]);

export const hashOf = (bytes) => createHash('sha256').update(bytes).digest('hex');

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** The repository-relative path as forward-slash segments, or throws. */
export function checkRelativePath(path) {
  if (typeof path !== 'string' || path.trim() === '') throw new Refused(400, 'No file named.');
  const unified = path.replaceAll('\\', '/');
  if (unified.startsWith('/') || isAbsolute(path) || unified.includes(':')) throw new Refused(400, 'The path must be relative to the repository.');
  const segments = unified.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) throw new Refused(400, 'The path must not contain empty, "." or ".." parts.');
  if (!/\.md$/i.test(unified)) throw new Refused(400, 'Only Markdown (.md) files can be opened here.');
  return segments.join('/');
}

async function exists(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

/** The real path of a linked repository, looked up in the saved workspace data. */
export async function repositoryRoot(dataDir, workspaceId, repositoryId) {
  if (!ID.test(workspaceId ?? '') || !ID.test(repositoryId ?? '')) throw new Refused(400, 'Unknown workspace or repository.');
  let data;
  try {
    data = JSON.parse(await readFile(join(dataDir, `prodometer.workspace.v1.${workspaceId}.json`), 'utf8'));
  } catch {
    throw new Refused(404, 'That workspace is not saved yet.');
  }
  const repository = (data.repositories ?? []).find((r) => r.id === repositoryId);
  if (!repository) throw new Refused(404, 'That repository is not linked to any project in this workspace.');
  const folder = repository.localPath;
  if (typeof folder !== 'string' || !isAbsolute(folder)) throw new Refused(409, 'This repository has no folder on this computer.');
  let root;
  try {
    root = await realpath(folder);
    if (!(await stat(root)).isDirectory()) throw new Error();
  } catch {
    throw new Refused(409, `The folder ${folder} does not exist.`);
  }
  if (!(await exists(join(root, '.git')))) throw new Refused(409, `${folder} is not a Git repository (it has no .git), so Prodometer does not open files in it.`);
  return root;
}

/** The real path of a document inside `root`, or throws when it is outside or missing. */
async function documentPath(root, relativePath) {
  const target = join(root, ...relativePath.split('/'));
  let real;
  try {
    real = await realpath(target);
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Refused(404, `${relativePath} is not in the repository any more.`);
    throw error;
  }
  const inside = relative(root, real);
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) throw new Refused(403, `${relativePath} leads outside the repository.`);
  const info = await stat(real);
  if (!info.isFile()) throw new Refused(400, `${relativePath} is not a file.`);
  if (info.size > MAX_FILE) throw new Refused(413, `${relativePath} is larger than ${MAX_FILE / 1024 / 1024} MB.`);
  return { real, info };
}

/** Splits raw bytes into the text shown for editing (LF, no BOM) and how to write it back. */
export function decode(bytes) {
  let text = bytes.toString('utf8');
  const bom = text.startsWith('﻿');
  if (bom) text = text.slice(1);
  const crlf = text.includes('\r\n');
  return { text: crlf ? text.replaceAll('\r\n', '\n') : text, bom, lineEndings: crlf ? 'crlf' : 'lf' };
}

/** The bytes to write for edited text, in the line endings and BOM of the file it replaces. */
export function encode(text, { bom, lineEndings }) {
  let body = text.replaceAll('\r\n', '\n');
  if (lineEndings === 'crlf') body = body.replaceAll('\n', '\r\n');
  return Buffer.from((bom ? '﻿' : '') + body, 'utf8');
}

/**
 * Every Markdown file in the repository, skipping SKIPPED_FOLDERS and links, each with its
 * outline (title, opening paragraph, headings, and the other files here it points to).
 */
export async function scan(root) {
  const files = [];
  const texts = [];
  async function walk(folder, prefix, depth) {
    if (depth > MAX_DEPTH || files.length >= MAX_FILES) return;
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= MAX_FILES) return;
      if (entry.isSymbolicLink()) continue;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name.toLowerCase())) await walk(join(folder, entry.name), path, depth + 1);
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        const full = join(folder, entry.name);
        const info = await stat(full);
        if (info.size > MAX_FILE) continue;
        const bytes = await readFile(full);
        files.push({ path, size: info.size, modifiedAt: Math.round(info.mtimeMs), hash: hashOf(bytes) });
        texts.push(decode(bytes).text);
      }
    }
  }
  await walk(root, '', 0);
  const known = files.map((file) => file.path);
  return files.map((file, index) => ({ ...file, outline: outline(texts[index], file.path, known) }));
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_FILE) {
        reject(new Refused(413, 'The text is too large.'));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readDocument(root, path) {
  const { real, info } = await documentPath(root, path);
  const bytes = await readFile(real);
  const { text, lineEndings } = decode(bytes);
  return { path, content: text, lineEndings, hash: hashOf(bytes), size: info.size, modifiedAt: Math.round(info.mtimeMs) };
}

/**
 * The request handler, mounted at DOCUMENTS_PATH. Every request but the first names
 * ?workspace=<id>&repository=<id>.
 *   GET  (no query)          { available: true }, so the page can tell the plugin is there
 *   GET  ?…                  { files: [{ path, size, modifiedAt, hash, outline }] } every .md file
 *   GET  ?…&path=<relative>  { path, content, lineEndings, hash, size, modifiedAt }
 *   PUT  ?…&path=<relative>  body is the new text; x-prodometer-base is the hash it replaces.
 *                            { path, hash, size, modifiedAt }, or 409 { error, current }.
 */
export function createDocumentsHandler(dataDir) {
  let queue = Promise.resolve();
  const serial = (work) => {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
  };

  return async (req, res) => {
    const why = refusal(req);
    if (why) return send(res, 403, { error: why });
    const url = new URL(req.url || '/', 'http://localhost');
    // A request naming nothing asks only whether this server offers documents.
    if (req.method === 'GET' && url.search === '') return send(res, 200, { available: true });
    try {
      const root = await repositoryRoot(dataDir, url.searchParams.get('workspace'), url.searchParams.get('repository'));
      const rawPath = url.searchParams.get('path');
      if (req.method === 'GET' && rawPath === null) return send(res, 200, { files: await scan(root) });
      const path = checkRelativePath(rawPath);
      if (req.method === 'GET') return send(res, 200, await readDocument(root, path));
      if (req.method !== 'PUT') return send(res, 405, { error: 'Method not allowed.' });
      const base = req.headers[BASE_HEADER];
      if (typeof base !== 'string' || base === '') return send(res, 400, { error: 'Missing the hash of the file this write replaces.' });
      const text = await readBody(req);
      const outcome = await serial(async () => {
        const { real } = await documentPath(root, path);
        const before = await readFile(real);
        if (hashOf(before) !== base) {
          return { status: 409, body: { error: `${path} changed on disk after you opened it. Nothing was written.`, current: await readDocument(root, path) } };
        }
        const bytes = encode(text, decode(before));
        const temp = join(dirname(real), `.${basename(real)}.prodometer-${process.pid}.tmp`);
        try {
          await writeFile(temp, bytes);
          await rename(temp, real);
        } catch (error) {
          await rm(temp, { force: true });
          throw error;
        }
        const info = await stat(real);
        return { status: 200, body: { path, hash: hashOf(bytes), size: info.size, modifiedAt: Math.round(info.mtimeMs) } };
      });
      return send(res, outcome.status, outcome.body);
    } catch (error) {
      if (error instanceof Refused) return send(res, error.status, { error: error.message });
      const busy = error?.code === 'EPERM' || error?.code === 'EBUSY' || error?.code === 'EACCES';
      return send(res, busy ? 423 : 500, { error: busy ? 'The file is locked by another program, or Prodometer may not write it. Close it there and try again.' : error instanceof Error ? error.message : 'Could not read or write the file.' });
    }
  };
}

/** The Vite plugin: serves repository documents while the dev server runs. */
export function previewDocuments(dataDir = defaultDataDir()) {
  return {
    name: 'prodometer-preview-documents',
    configureServer(server) {
      server.middlewares.use(DOCUMENTS_PATH, createDocumentsHandler(dataDir));
    },
  };
}

