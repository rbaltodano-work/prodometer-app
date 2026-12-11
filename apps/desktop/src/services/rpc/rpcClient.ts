// A ProdometerClient that forwards every call to the Rust core.
//
// Each method's arguments travel as a JSON array in the order client.ts declares them, by
// method name; the core's adapter (crates/prodometer-app/src/rpc.rs) reads them and calls
// one service as the person. Two transports reach it:
//
//   * the desktop shell's IPC (Tauri), in the desktop app;
//   * the development bridge (`npm run dev:rust`), which lets the browser preview run
//     against the real core while developing.
//
// Nothing here holds a rule. The one translation is the Activity filter's dates: the core
// has no time zone, so calendar dates become this computer's local midnight-to-midnight.

import type { ActivityFilter } from '../../domain/types';
import { ProdometerError, type ErrorCode, type ProdometerClient } from '../client';

/** Sends one call and resolves to its result, or rejects with `{ code, message, field }`. */
export type Transport = (method: string, args: unknown[]) => Promise<unknown>;

interface WireError {
  code?: unknown;
  message?: unknown;
  field?: unknown;
}

const CODES: readonly ErrorCode[] = ['forbidden', 'invalid_state', 'invalid_input', 'not_found', 'conflict', 'unavailable'];

/** The refusal as the interface knows it. */
export function toError(error: unknown): ProdometerError {
  if (error instanceof ProdometerError) return error;
  const wire = (typeof error === 'object' && error !== null ? error : {}) as WireError;
  const code = CODES.includes(wire.code as ErrorCode) ? (wire.code as ErrorCode) : 'unavailable';
  const message = typeof wire.message === 'string' ? wire.message : typeof error === 'string' ? error : 'Prodometer did not answer.';
  return new ProdometerError(code, message, typeof wire.field === 'string' ? wire.field : undefined);
}

function localDay(date: string, nextDay: boolean): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return undefined;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + (nextDay ? 1 : 0)).getTime() - (nextDay ? 1 : 0);
}

/** The Activity filter with its dates as unix milliseconds, both ends included. */
export function activityFilterForCore(filter: ActivityFilter | undefined): Record<string, unknown> {
  const { from, to, ...rest } = filter ?? {};
  return { ...rest, from: from ? localDay(from, false) : undefined, to: to ? localDay(to, true) : undefined };
}

const ARGUMENTS: Partial<Record<keyof ProdometerClient, (args: unknown[]) => unknown[]>> = {
  listActivity: ([filter, ...rest]) => [activityFilterForCore(filter as ActivityFilter | undefined), ...rest],
};

/** Calls that go to the core. Anything else (such as a check for `then`) is not a method. */
function isMethod(name: string | symbol): name is keyof ProdometerClient & string {
  return typeof name === 'string' && name !== 'then' && name !== 'constructor' && !name.startsWith('$$');
}

export function createRpcClient(transport: Transport): ProdometerClient {
  const methods = new Map<string, (...args: unknown[]) => Promise<unknown>>();
  return new Proxy({} as ProdometerClient, {
    get(_target, name) {
      if (!isMethod(name)) return undefined;
      let method = methods.get(name);
      if (!method) {
        method = async (...args: unknown[]) => {
          const prepared = (ARGUMENTS[name]?.(args) ?? args).map((a) => (a === undefined ? null : a));
          // Trailing nulls are left off: the core reads a missing argument as "not given".
          while (prepared.length > 0 && prepared[prepared.length - 1] === null) prepared.pop();
          try {
            return await transport(name, prepared);
          } catch (error) {
            throw toError(error);
          }
        };
        methods.set(name, method);
      }
      return method;
    },
  });
}

// ---- Transports -----------------------------------------------------------

interface TauriInternals {
  invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
}

/** The desktop shell's IPC, when this page runs inside it. */
export function tauriTransport(): Transport | null {
  const internals = (globalThis as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  if (!internals || typeof internals.invoke !== 'function') return null;
  return (method, args) => internals.invoke('rpc', { method, args });
}

/**
 * In the desktop window a link that opens a new window would go nowhere: send http and
 * https links to the system browser instead. Other schemes are left alone (and do nothing).
 */
export function openLinksInBrowser(doc: Document = document): boolean {
  const internals = (globalThis as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  if (!internals) return false;
  doc.addEventListener('click', (event) => {
    const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor || anchor.target !== '_blank') return;
    if (!/^https?:\/\//i.test(anchor.href)) return;
    event.preventDefault();
    void internals.invoke('open_external', { url: anchor.href });
  });
  return true;
}

export const BRIDGE_PATH = '/__prodometer/rpc';
const HEADERS = { 'x-prodometer-store': '1' };

/**
 * The development bridge, when the dev server forwards it (`npm run dev:rust`). Resolves to
 * null when nothing answers, so the preview falls back to its stand-in.
 */
export async function bridgeTransport(fetchImpl: typeof fetch = (input, init) => fetch(input, init)): Promise<Transport | null> {
  try {
    const probe = await fetchImpl(BRIDGE_PATH, { headers: HEADERS, cache: 'no-store' });
    if (!probe.ok || !(probe.headers.get('Content-Type') ?? '').includes('application/json')) return null;
    if (((await probe.json()) as { available?: unknown }).available !== true) return null;
  } catch {
    return null;
  }
  return async (method, args) => {
    let response: Response;
    try {
      response = await fetchImpl(BRIDGE_PATH, {
        method: 'POST',
        headers: { ...HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, args }),
        cache: 'no-store',
      });
    } catch {
      throw { code: 'unavailable', message: 'The Prodometer core did not answer. Is prodometer-dev-server still running?' };
    }
    const body = (await response.json().catch(() => ({}))) as { ok?: unknown; error?: unknown };
    if (!response.ok) throw { code: 'unavailable', message: `The development bridge answered ${response.status}.` };
    if (body.error !== undefined) throw body.error;
    return body.ok;
  };
}

/**
 * Calls `onChange` whenever an agent has changed something, so the screens read again at
 * once instead of at their next refresh. It asks the core for its change count every two
 * seconds; the call is cheap and touches no data.
 */
export function watchChanges(transport: Transport, onChange: () => void, every = 2000): () => void {
  let last: number | null = null;
  let stopped = false;
  const tick = async () => {
    try {
      const count = Number(await transport('changeCount', []));
      if (last !== null && count !== last) onChange();
      last = count;
    } catch {
      // The next tick tries again.
    }
    if (!stopped) timer = setTimeout(tick, every);
  };
  let timer = setTimeout(tick, 0);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
