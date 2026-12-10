// Saves the browser preview's data to files on this computer.
//
// The browser preview keeps its data in a key-value store (services/memory). In the
// browser that was local storage, which is lost when site data is cleared and differs per
// browser and port. While the Vite dev server runs, this plugin serves that store from a
// folder instead, one JSON file per key: the registry, and one file per workspace,
// mirroring the desktop app's one database file per workspace.
//
// The folder is outside the repository, in the user's local (not roaming) app data:
//   Windows  %LOCALAPPDATA%\Prodometer\preview
//   macOS    ~/Library/Application Support/Prodometer/preview
//   other    $XDG_DATA_HOME/prodometer/preview, or ~/.local/share/prodometer/preview
// PRODOMETER_DATA_DIR overrides it.
//
// This is a development stand-in like the rest of the preview, not the product's storage:
// the desktop app keeps SQLite files through prodometer-core. It only answers requests
// from the page it serves: the Host must be this computer, a cross-site Origin is
// refused, and every request must carry a custom header, which a page on another site
// cannot send without the server's consent.
//
// Several windows can have the preview open at once, each holding its own copy. So every
// write names the version it was based on (x-prodometer-base: a hash of the content it
// last saw, or "none"), and a write based on anything but the file's current content is
// refused with 409. A window that falls behind is told to reload; it never overwrites.

import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';

export const STORE_PATH = '/__prodometer/store';
export const STORE_HEADER = 'x-prodometer-store';
export const BASE_HEADER = 'x-prodometer-base';
const KEY = /^prodometer\.[a-z]+\.v[0-9]+(\.[A-Za-z0-9-]{1,64})?$/;
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const MAX_BODY = 32 * 1024 * 1024;

export function defaultDataDir(env = process.env) {
  if (env.PRODOMETER_DATA_DIR) return env.PRODOMETER_DATA_DIR;
  if (platform() === 'win32') return join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Prodometer', 'preview');
  if (platform() === 'darwin') return join(homedir(), 'Library', 'Application Support', 'Prodometer', 'preview');
  return join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'prodometer', 'preview');
}

const fileFor = (dir, key) => join(dir, `${key}.json`);

/** The version of a value: a short hash of its content. */
export const versionOf = (value) => createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 16);

async function currentVersion(dir, key) {
  try {
    return versionOf(await readFile(fileFor(dir, key), 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return 'none';
    throw error;
  }
}

const STALE = 'Another window saved a newer version of this data. Reload this page to see it.';

function hostname(host) {
  if (!host) return '';
  if (host.startsWith('[')) return host.slice(0, host.indexOf(']') + 1);
  return host.split(':')[0];
}

/** Why a request is refused, or null when it may proceed. */
export function refusal(req) {
  const host = req.headers.host;
  if (!LOCAL_HOSTS.has(hostname(host))) return 'The store answers only requests addressed to this computer.';
  const origin = req.headers.origin;
  if (origin && origin !== `http://${host}` && origin !== `https://${host}`) return 'The store answers only the page it serves.';
  if (req.headers[STORE_HEADER] !== '1') return 'Missing the store header.';
  return null;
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
      if (size > MAX_BODY) {
        reject(new Error('Too large.'));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Writes beside the file, keeps the previous version as .bak, then swaps the new one in. */
async function writeAtomically(dir, key, value) {
  await mkdir(dir, { recursive: true });
  const file = fileFor(dir, key);
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, value, 'utf8');
  try {
    await copyFile(file, `${file}.bak`);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  await rename(temp, file);
}

async function readAll(dir) {
  const items = {};
  const versions = {};
  let names = [];
  try {
    names = await readdir(dir);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const key = name.slice(0, -'.json'.length);
    if (!KEY.test(key)) continue;
    items[key] = await readFile(join(dir, name), 'utf8');
    versions[key] = versionOf(items[key]);
  }
  return { items, versions };
}

/**
 * The request handler, for a Connect-style middleware stack mounted at STORE_PATH.
 *   GET    /           { location, items: { key: value }, versions: { key: version } }
 *   PUT    /<key>      body is the value, stored as given; answers { version }
 *   DELETE /<key>      removes the value; its .bak stays
 * PUT and DELETE need x-prodometer-base, the version they replace ("none" for a new
 * key); otherwise 409. Writes are queued so that a check and its write are never split.
 */
export function createStoreHandler(dir) {
  let queue = Promise.resolve();
  const serial = (work) => {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
  };

  return async (req, res) => {
    const why = refusal(req);
    if (why) return send(res, 403, { error: why });
    const path = (req.url || '/').split('?')[0];
    const key = decodeURIComponent(path.replace(/^\/+/, ''));
    try {
      if (req.method === 'GET' && key === '') return send(res, 200, { location: dir, ...(await serial(() => readAll(dir))) });
      if (!KEY.test(key)) return send(res, 400, { error: 'Not a store key.' });
      if (req.method !== 'PUT' && req.method !== 'DELETE') return send(res, 405, { error: 'Method not allowed.' });
      const base = req.headers[BASE_HEADER];
      if (typeof base !== 'string' || base === '') return send(res, 400, { error: 'Missing the version this write is based on.' });
      const value = req.method === 'PUT' ? await readBody(req) : null;
      if (value !== null) JSON.parse(value);
      const outcome = await serial(async () => {
        const current = await currentVersion(dir, key);
        if (current !== base) return { status: 409, body: { error: STALE, current } };
        if (value === null) {
          await rm(fileFor(dir, key), { force: true });
          return { status: 200, body: { removed: key, version: 'none' } };
        }
        await writeAtomically(dir, key, value);
        return { status: 200, body: { saved: key, version: versionOf(value) } };
      });
      return send(res, outcome.status, outcome.body);
    } catch (error) {
      return send(res, error instanceof SyntaxError ? 400 : 500, { error: error instanceof Error ? error.message : 'Could not save.' });
    }
  };
}

/** The Vite plugin: serves the store from `dir` while the dev server runs. */
export function previewStore(dir = defaultDataDir()) {
  return {
    name: 'prodometer-preview-store',
    configureServer(server) {
      server.middlewares.use(STORE_PATH, createStoreHandler(dir));
    },
  };
}
