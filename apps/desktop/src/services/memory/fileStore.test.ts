import { describe, expect, it } from 'vitest';
import { MemoryClient } from './memoryClient';
import { importFromLocalStorage, openFileStore, STORE_PATH } from './fileStore';

/** A stand-in for the dev server: files in a Map, and a switch to make it fail. */
function fakeServer(initial: Record<string, string> = {}) {
  const files = new Map(Object.entries(initial));
  const requests: string[] = [];
  const server = { files, requests, failing: false };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    requests.push(`${method} ${url}`);
    if ((init?.headers as Record<string, string> | undefined)?.['x-prodometer-store'] !== '1') return json(403, { error: 'Missing the store header.' });
    if (server.failing) return json(500, { error: 'disk full' });
    const version = (value: string | undefined) => (value === undefined ? 'none' : `v${value.length}-${[...value].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)}`);
    if (method === 'GET') return json(200, { location: 'C:\\data\\Prodometer\\preview', items: Object.fromEntries(files), versions: Object.fromEntries([...files].map(([k, v]) => [k, version(v)])) });
    const key = decodeURIComponent(url.slice(STORE_PATH.length + 1));
    const base = (init?.headers as Record<string, string>)['x-prodometer-base'];
    if (base !== version(files.get(key))) return json(409, { error: 'Another window saved a newer version of this data. Reload this page to see it.' });
    if (method === 'PUT') files.set(key, String(init?.body));
    if (method === 'DELETE') files.delete(key);
    return json(200, { version: version(files.get(key)) });
  };
  return { server, fetchImpl: fetchImpl as typeof fetch };
}

describe('file store', () => {
  it('is absent when no dev server offers it', async () => {
    expect(await openFileStore(async () => new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))).toBeNull();
    expect(await openFileStore(async () => Promise.reject(new TypeError('offline')))).toBeNull();
  });

  it('reads what was saved and writes each change to the server', async () => {
    const { server, fetchImpl } = fakeServer({ 'prodometer.registry.v1': '{"a":1}' });
    const store = await openFileStore(fetchImpl);
    if (!store) throw new Error('expected a store');
    expect(store.location).toBe('C:\\data\\Prodometer\\preview');
    expect(store.getItem('prodometer.registry.v1')).toBe('{"a":1}');

    store.setItem('prodometer.workspace.v1.w1', '{"b":1}');
    store.setItem('prodometer.workspace.v1.w1', '{"b":2}');
    store.removeItem('prodometer.registry.v1');
    expect(await store.flush()).toBe(true);
    expect(Object.fromEntries(server.files)).toEqual({ 'prodometer.workspace.v1.w1': '{"b":2}' });
    expect(store.hasUnsaved()).toBe(false);
  });

  it('says when saving fails, keeps the change, and says when it works again', async () => {
    const { server, fetchImpl } = fakeServer();
    const store = await openFileStore(fetchImpl);
    if (!store) throw new Error('expected a store');
    const problems: Array<string | null> = [];
    store.onProblem((problem) => problems.push(problem));

    server.failing = true;
    store.setItem('prodometer.registry.v1', '{"v":1}');
    expect(await store.flush()).toBe(false);
    expect(store.hasUnsaved()).toBe(true);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('disk full');
    expect(store.getItem('prodometer.registry.v1')).toBe('{"v":1}');

    server.failing = false;
    expect(await store.flush()).toBe(true);
    expect(server.files.get('prodometer.registry.v1')).toBe('{"v":1}');
    expect(problems).toEqual([expect.any(String), null]);
  });

  it('keeps a workspace made through the client across a restart', async () => {
    const { fetchImpl } = fakeServer();
    const first = await openFileStore(fetchImpl);
    if (!first) throw new Error('expected a store');
    const client = new MemoryClient({ store: first, dataLocation: first.location });
    await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
    expect((await client.capabilities()).dataLocation).toBe('C:\\data\\Prodometer\\preview');
    await first.flush();

    const second = await openFileStore(fetchImpl);
    if (!second) throw new Error('expected a store');
    const again = new MemoryClient({ store: second });
    expect((await again.listProjects()).map((p) => p.project.name)).toEqual(['Parcel Atlas']);
  });
});

describe('two windows', () => {
  it('writes nothing when a value is saved unchanged, so reading in a stale window is harmless', async () => {
    const { server, fetchImpl } = fakeServer({ 'prodometer.registry.v1': '{"v":0}' });
    const stale = await openFileStore(fetchImpl);
    const other = await openFileStore(fetchImpl);
    if (!stale || !other) throw new Error('expected two stores');
    other.setItem('prodometer.registry.v1', '{"v":1}');
    await other.flush();

    const before = server.requests.length;
    stale.setItem('prodometer.registry.v1', '{"v":0}');
    stale.removeItem('prodometer.workspace.v1.never-existed');
    expect(await stale.flush()).toBe(true);
    expect(server.requests.length).toBe(before);
  });

  it('stops saving in the window that fell behind, and asks for a reload instead of overwriting', async () => {
    const { server, fetchImpl } = fakeServer({ 'prodometer.registry.v1': '{"v":0}' });
    const a = await openFileStore(fetchImpl);
    const b = await openFileStore(fetchImpl);
    if (!a || !b) throw new Error('expected two stores');
    const problems: Array<string | null> = [];
    b.onProblem((problem) => problems.push(problem));

    a.setItem('prodometer.registry.v1', '{"v":"A"}');
    expect(await a.flush()).toBe(true);

    b.setItem('prodometer.registry.v1', '{"v":"B"}');
    expect(await b.flush()).toBe(false);
    expect(server.files.get('prodometer.registry.v1')).toBe('{"v":"A"}');
    expect(problems).toEqual([expect.stringMatching(/Reload this page/)]);

    // Nothing more is written from the stale window, not even other keys.
    const before = server.requests.length;
    b.setItem('prodometer.workspace.v1.w1', '{}');
    expect(await b.flush()).toBe(false);
    expect(server.requests.length).toBe(before);
    expect(b.hasUnsaved()).toBe(true);

    // A keeps saving on top of its own writes.
    a.setItem('prodometer.registry.v1', '{"v":"A2"}');
    expect(await a.flush()).toBe(true);
  });
});

describe('import from local storage', () => {
  it('moves the registry and workspaces once, leaves display preferences, and clears what it moved', async () => {
    const { server, fetchImpl } = fakeServer();
    const store = await openFileStore(fetchImpl);
    if (!store) throw new Error('expected a store');
    window.localStorage.clear();
    window.localStorage.setItem('prodometer.registry.v1', '{"r":1}');
    window.localStorage.setItem('prodometer.workspace.v1.w1', '{"w":1}');
    window.localStorage.setItem('prodometer.theme', 'dark');

    expect(await importFromLocalStorage(store, window.localStorage)).toBe(2);
    expect(Object.fromEntries(server.files)).toEqual({ 'prodometer.registry.v1': '{"r":1}', 'prodometer.workspace.v1.w1': '{"w":1}' });
    expect(window.localStorage.getItem('prodometer.registry.v1')).toBeNull();
    expect(window.localStorage.getItem('prodometer.theme')).toBe('dark');

    // Once the files exist, local storage is never read again.
    window.localStorage.setItem('prodometer.registry.v1', '{"stale":true}');
    expect(await importFromLocalStorage(store, window.localStorage)).toBe(0);
    expect(server.files.get('prodometer.registry.v1')).toBe('{"r":1}');
    window.localStorage.clear();
  });

  it('leaves local storage alone if the files cannot be written', async () => {
    const { server, fetchImpl } = fakeServer();
    const store = await openFileStore(fetchImpl);
    if (!store) throw new Error('expected a store');
    window.localStorage.clear();
    window.localStorage.setItem('prodometer.registry.v1', '{"r":1}');
    server.failing = true;
    expect(await importFromLocalStorage(store, window.localStorage)).toBe(0);
    expect(window.localStorage.getItem('prodometer.registry.v1')).toBe('{"r":1}');
    window.localStorage.clear();
  });
});
