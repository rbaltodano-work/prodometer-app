// A key-value store backed by files on this computer, through the dev server
// (preview-store.mjs). The browser preview's data then outlives cleared site data and
// does not depend on which browser or port opened it.
//
// The whole store is read once at start, so reads stay synchronous as MemoryClient
// expects. Each change is written in the background: the latest value per key, one
// request at a time, retried until it succeeds. Anyone listening is told when saving
// fails and when it recovers, and leaving the page while a change is unsaved asks first.
//
// Each write names the version it replaces. If another window saved first, the server
// refuses (409), and this window stops saving and asks to be reloaded rather than
// overwrite the newer data.

import type { KeyValueStore } from './memoryClient';

export const STORE_PATH = '/__prodometer/store';
const HEADERS = { 'x-prodometer-store': '1' };
const RETRY_MILLIS = 5_000;

export type SaveProblem = string | null;

export interface FileStore extends KeyValueStore {
  /** The folder the dev server writes to. */
  readonly location: string;
  /** Keys present when the store was opened. */
  keys(): string[];
  /** Resolves once everything changed so far is saved, or to false if saving failed. */
  flush(): Promise<boolean>;
  /** Called with a message when saving fails and with null when it works again. */
  onProblem(listener: (problem: SaveProblem) => void): () => void;
  hasUnsaved(): boolean;
}

type Fetch = typeof fetch;

/** Opens the store, or resolves to null when no dev server offers one (a static build). */
export async function openFileStore(fetchImpl: Fetch = (input, init) => fetch(input, init)): Promise<FileStore | null> {
  let response: Response;
  try {
    response = await fetchImpl(STORE_PATH, { headers: HEADERS, cache: 'no-store' });
  } catch {
    return null;
  }
  if (!response.ok || !(response.headers.get('Content-Type') ?? '').includes('application/json')) return null;
  const body = (await response.json()) as { location?: unknown; items?: unknown; versions?: unknown };
  if (typeof body.location !== 'string' || typeof body.items !== 'object' || body.items === null) return null;

  const values = new Map<string, string>(Object.entries(body.items as Record<string, string>));
  /** The version on disk of each key, as this window last knew it. */
  const versions = new Map<string, string>(Object.entries((body.versions ?? {}) as Record<string, string>));
  /** Set when another window saved first: nothing more is written from this one. */
  let stale = false;
  /** Changes not yet saved: the value to write, or null to remove. */
  const unsaved = new Map<string, string | null>();
  const listeners = new Set<(problem: SaveProblem) => void>();
  let problem: SaveProblem = null;
  let running: Promise<boolean> | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const report = (next: SaveProblem) => {
    if (next === problem) return;
    problem = next;
    listeners.forEach((listener) => listener(next));
  };

  async function send(key: string, value: string | null): Promise<void> {
    const url = `${STORE_PATH}/${encodeURIComponent(key)}`;
    const headers = { ...HEADERS, 'x-prodometer-base': versions.get(key) ?? 'none' };
    const result = await fetchImpl(url, value === null ? { method: 'DELETE', headers } : { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: value });
    if (result.status === 409) {
      stale = true;
      throw new Error('stale');
    }
    if (result.ok) {
      const saved = (await result.json()) as { version?: unknown };
      if (typeof saved.version === 'string' && saved.version !== 'none') versions.set(key, saved.version);
      else versions.delete(key);
      return;
    }
    let message = `the server answered ${result.status}`;
    try {
      const detail = (await result.json()) as { error?: unknown };
      if (typeof detail.error === 'string') message = detail.error;
    } catch {
      // Keep the status.
    }
    throw new Error(message);
  }

  async function drain(): Promise<boolean> {
    while (unsaved.size > 0) {
      if (stale) return false;
      const [key, value] = unsaved.entries().next().value as [string, string | null];
      try {
        await send(key, value);
      } catch (error) {
        if (stale) {
          report('Another window or tab saved newer data, so changes made here since are not saved. Reload this page to continue with the latest.');
          return false;
        }
        report(`Changes are not being saved to ${body.location as string}: ${error instanceof Error ? error.message : 'the dev server did not answer'}. Prodometer keeps trying; keep this page open.`);
        clearTimeout(retry);
        retry = setTimeout(() => void start(), RETRY_MILLIS);
        return false;
      }
      // Only forget the change if no newer value arrived while it was being sent.
      if (unsaved.get(key) === value) unsaved.delete(key);
    }
    report(null);
    return true;
  }

  function start(): Promise<boolean> {
    if (!running) running = drain().finally(() => (running = null));
    return running;
  }

  return {
    location: body.location,
    keys: () => [...values.keys()],
    getItem: (key) => values.get(key) ?? null,
    setItem(key, value) {
      // Reading some pages saves the workspace unchanged; that must not cost a write,
      // or a window that has merely fallen behind would be told to reload for nothing.
      if (values.get(key) === value) return;
      values.set(key, value);
      unsaved.set(key, value);
      void start();
    },
    removeItem(key) {
      if (!values.has(key)) return;
      values.delete(key);
      unsaved.set(key, null);
      void start();
    },
    async flush() {
      if (unsaved.size === 0 && !running) return true;
      await start();
      // A change made during the last request is sent by the next round.
      return unsaved.size === 0 ? true : start();
    },
    onProblem(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hasUnsaved: () => unsaved.size > 0,
  };
}

/**
 * Moves the preview's data from local storage into the file store the first time the
 * file store is used, so that nothing made before is lost. Only data keys move: the
 * registry and workspaces. Display preferences (theme, Overview layout) stay in local
 * storage. The local copies are removed once the files are written.
 */
export async function importFromLocalStorage(store: FileStore, local: Storage): Promise<number> {
  if (store.getItem('prodometer.registry.v1') !== null) return 0;
  const keys: string[] = [];
  for (let i = 0; i < local.length; i += 1) {
    const key = local.key(i);
    if (key === 'prodometer.registry.v1' || key?.startsWith('prodometer.workspace.v1.')) keys.push(key);
  }
  if (keys.length === 0) return 0;
  for (const key of keys) {
    const value = local.getItem(key);
    if (value !== null) store.setItem(key, value);
  }
  if (!(await store.flush())) return 0;
  for (const key of keys) local.removeItem(key);
  return keys.length;
}
