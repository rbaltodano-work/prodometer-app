// @vitest-environment node
// The dev server's file store, against a real temporary folder.

import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStoreHandler, defaultDataDir, refusal, versionOf } from './preview-store.mjs';

let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'prodometer-store-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const HEADERS = { host: '127.0.0.1:5174', 'x-prodometer-store': '1' };

async function call(handler, method, url, { body = '', headers = HEADERS, base = 'none' } = {}) {
  const req = Readable.from(body ? [Buffer.from(body)] : []);
  Object.assign(req, { method, url, headers: method === 'GET' ? headers : { ...headers, 'x-prodometer-base': base } });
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
  await handler(req, res);
  return { status: res.statusCode, json: JSON.parse(res.body) };
}

describe('preview store', () => {
  it('saves values as files, one per key, and reads them all back', async () => {
    const handler = createStoreHandler(dir);
    expect((await call(handler, 'GET', '/')).json).toEqual({ location: dir, items: {}, versions: {} });

    expect((await call(handler, 'PUT', '/prodometer.registry.v1', { body: '{"a":1}' })).status).toBe(200);
    expect((await call(handler, 'PUT', '/prodometer.workspace.v1.0b9c-41aa', { body: '{"b":2}' })).status).toBe(200);
    expect(await readFile(join(dir, 'prodometer.registry.v1.json'), 'utf8')).toBe('{"a":1}');

    const { json } = await call(handler, 'GET', '/');
    expect(json.items).toEqual({ 'prodometer.registry.v1': '{"a":1}', 'prodometer.workspace.v1.0b9c-41aa': '{"b":2}' });
    expect(json.versions['prodometer.registry.v1']).toBe(versionOf('{"a":1}'));
  });

  it('keeps the previous version as .bak and leaves no temporary file', async () => {
    const handler = createStoreHandler(dir);
    await call(handler, 'PUT', '/prodometer.registry.v1', { body: '{"v":1}' });
    await call(handler, 'PUT', '/prodometer.registry.v1', { body: '{"v":2}', base: versionOf('{"v":1}') });
    expect(await readFile(join(dir, 'prodometer.registry.v1.json.bak'), 'utf8')).toBe('{"v":1}');
    expect((await readdir(dir)).sort()).toEqual(['prodometer.registry.v1.json', 'prodometer.registry.v1.json.bak']);
  });

  it('removes a value and keeps its backup', async () => {
    const handler = createStoreHandler(dir);
    await call(handler, 'PUT', '/prodometer.workspace.v1.abc', { body: '{}' });
    await call(handler, 'PUT', '/prodometer.workspace.v1.abc', { body: '{"x":1}', base: versionOf('{}') });
    expect((await call(handler, 'DELETE', '/prodometer.workspace.v1.abc', { base: versionOf('{"x":1}') })).status).toBe(200);
    expect((await call(handler, 'GET', '/')).json.items).toEqual({});
    expect(await readdir(dir)).toEqual(['prodometer.workspace.v1.abc.json.bak']);
  });

  it('refuses a write based on a version that is no longer the file’s, so no window overwrites another', async () => {
    const handler = createStoreHandler(dir);
    const first = await call(handler, 'PUT', '/prodometer.registry.v1', { body: '{"from":"A"}' });
    expect(first.json.version).toBe(versionOf('{"from":"A"}'));

    // Window B started before A saved, so it believes there is no file yet.
    const late = await call(handler, 'PUT', '/prodometer.registry.v1', { body: '{"from":"B"}', base: 'none' });
    expect(late.status).toBe(409);
    expect(late.json.error).toMatch(/Reload/);
    // B, holding an old version, cannot delete either.
    expect((await call(handler, 'DELETE', '/prodometer.registry.v1', { base: 'stale' })).status).toBe(409);
    expect(await readFile(join(dir, 'prodometer.registry.v1.json'), 'utf8')).toBe('{"from":"A"}');

    // A write without a base is refused outright.
    const req = Readable.from([Buffer.from('{}')]);
    Object.assign(req, { method: 'PUT', url: '/prodometer.registry.v1', headers: HEADERS });
    const res = { statusCode: 0, body: '', setHeader() {}, end(text) { this.body = text; } };
    await handler(req, res);
    expect(res.statusCode).toBe(400);
  });

  it('refuses keys that could reach outside the folder, and values that are not JSON', async () => {
    const handler = createStoreHandler(dir);
    for (const url of ['/..%2F..%2Fevil', '/prodometer.registry.v1%2F..%2Fx', '/other.key', '/']) {
      expect((await call(handler, 'PUT', url, { body: '{}' })).status).toBe(400);
    }
    expect((await call(handler, 'PUT', '/prodometer.registry.v1', { body: 'not json' })).status).toBe(400);
    expect(await readdir(dir)).toEqual([]);
  });

  it('answers only its own page on this computer, with the store header', async () => {
    const handler = createStoreHandler(dir);
    const without = { host: '127.0.0.1:5174' };
    expect((await call(handler, 'GET', '/', { headers: without })).status).toBe(403);
    expect((await call(handler, 'GET', '/', { headers: { ...HEADERS, host: 'evil.example:5174' } })).status).toBe(403);
    expect((await call(handler, 'PUT', '/prodometer.registry.v1', { body: '{}', headers: { ...HEADERS, origin: 'https://evil.example' } })).status).toBe(403);
    expect(refusal({ headers: { ...HEADERS, origin: 'http://127.0.0.1:5174' } })).toBeNull();
    expect(refusal({ headers: { ...HEADERS, host: 'localhost:5174' } })).toBeNull();
    expect(refusal({ headers: { ...HEADERS, host: '[::1]:5174' } })).toBeNull();
  });

  it('keeps data in local app data, outside the repository, unless told otherwise', () => {
    expect(defaultDataDir({ PRODOMETER_DATA_DIR: '/somewhere' })).toBe('/somewhere');
    const chosen = defaultDataDir({ LOCALAPPDATA: 'C:\\Users\\someone\\AppData\\Local', XDG_DATA_HOME: '/home/someone/.local/share' });
    expect(chosen).toMatch(/[Pp]rodometer[\\/]preview$/);
  });
});
