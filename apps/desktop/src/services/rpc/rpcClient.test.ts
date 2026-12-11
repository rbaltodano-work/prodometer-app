import { describe, expect, it, vi } from 'vitest';
import { ProdometerError } from '../client';
import { activityFilterForCore, bridgeTransport, createRpcClient, toError, watchChanges, type Transport } from './rpcClient';

describe('the client that forwards to the Rust core', () => {
  it('sends each call by name with its arguments in order, leaving out trailing ones not given', async () => {
    const sent: Array<[string, unknown[]]> = [];
    const transport: Transport = async (method, args) => {
      sent.push([method, args]);
      return { ok: true };
    };
    const client = createRpcClient(transport);
    await client.updateTask('t1', { dueDate: null }, undefined);
    await client.listProjects();
    await client.setTaskBlocked('t1', null);
    expect(sent).toEqual([
      ['updateTask', ['t1', { dueDate: null }]],
      ['listProjects', []],
      ['setTaskBlocked', ['t1']],
    ]);
  });

  it('is not mistaken for a promise', () => {
    const client = createRpcClient(async () => null);
    expect((client as unknown as { then?: unknown }).then).toBeUndefined();
  });

  it('turns a refusal into a ProdometerError with its code and field', async () => {
    const client = createRpcClient(async () => {
      throw { code: 'invalid_input', message: 'Key must be letters.', field: 'key' };
    });
    const error = await client.createProject({ name: 'x', key: 'bad' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProdometerError);
    expect(error).toMatchObject({ code: 'invalid_input', message: 'Key must be letters.', field: 'key' });
    expect(toError('boom').code).toBe('unavailable');
    expect(toError({ code: 'strange', message: 'x' }).code).toBe('unavailable');
  });

  it('turns the Activity filter dates into this computer’s local day, both ends included', () => {
    const core = activityFilterForCore({ projectId: 'p', from: '2026-03-01', to: '2026-03-02' });
    expect(core.projectId).toBe('p');
    expect(core.from).toBe(new Date(2026, 2, 1).getTime());
    expect(core.to).toBe(new Date(2026, 2, 3).getTime() - 1);
    expect(activityFilterForCore(undefined)).toEqual({ from: undefined, to: undefined });
  });
});

describe('the development bridge', () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('is used only when the dev server forwards it', async () => {
    expect(await bridgeTransport(async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }))).toBeNull();
    expect(await bridgeTransport(async () => Promise.reject(new Error('offline')))).toBeNull();
  });

  it('posts the call with the Prodometer header and unwraps the answer', async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method) return json({ available: true });
      const body = JSON.parse(String(init.body)) as { method: string };
      return body.method === 'getProject' ? json({ error: { code: 'not_found', message: 'Project not found.' } }) : json({ ok: [1, 2] });
    });
    const transport = (await bridgeTransport(fetchImpl as unknown as typeof fetch))!;
    expect(await transport('listProjects', [])).toEqual([1, 2]);
    const headers = fetchImpl.mock.calls[1]![1]!.headers as Record<string, string>;
    expect(headers['x-prodometer-store']).toBe('1');
    await expect(createRpcClient(transport).getProject('p')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('watching for agents’ changes', () => {
  it('calls back when the change count moves, not on the first read', async () => {
    vi.useFakeTimers();
    let count = 3;
    const onChange = vi.fn();
    const stop = watchChanges(async () => count, onChange, 1000);
    await vi.advanceTimersByTimeAsync(0);
    expect(onChange).not.toHaveBeenCalled();
    count = 4;
    await vi.advanceTimersByTimeAsync(1000);
    expect(onChange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onChange).toHaveBeenCalledTimes(1);
    stop();
    vi.useRealTimers();
  });
});
