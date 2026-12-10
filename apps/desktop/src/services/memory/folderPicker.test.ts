import { describe, expect, it } from 'vitest';
import { openFolderPicker } from './folderPicker';
import { MemoryClient } from './memoryClient';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

describe('openFolderPicker', () => {
  it('is null without a dev server, or when the computer has no folder window', async () => {
    expect(await openFolderPicker(async () => Promise.reject(new TypeError('offline')))).toBeNull();
    expect(await openFolderPicker(async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }))).toBeNull();
    expect(await openFolderPicker(async () => json({ available: false }))).toBeNull();
  });

  it('sends the start folder with the store header and returns the path, or null when cancelled', async () => {
    const sent: RequestInit[] = [];
    const answers = [{ path: 'C:\\work\\atlas' }, { path: null }];
    const picker = await openFolderPicker(async (_url, init) => {
      sent.push(init ?? {});
      return init?.method === 'POST' ? json(answers.shift()) : json({ available: true });
    });
    expect(await picker!.pick('C:\\work')).toBe('C:\\work\\atlas');
    expect(await picker!.pick()).toBeNull();
    expect(JSON.parse(sent[1]!.body as string)).toEqual({ start: 'C:\\work' });
    expect((sent[1]!.headers as Record<string, string>)['x-prodometer-store']).toBe('1');
  });

  it('turns a server problem into a readable error', async () => {
    const picker = await openFolderPicker(async (_url, init) => (init?.method === 'POST' ? json({ error: 'A folder window is already open.' }, 409) : json({ available: true })));
    await expect(picker!.pick()).rejects.toThrow('A folder window is already open.');
  });
});

describe('the stand-in', () => {
  it('reports the picker in capabilities and refuses pickFolder without one', async () => {
    const without = new MemoryClient();
    expect((await without.capabilities()).folderPicker).toBe(false);
    await expect(without.pickFolder()).rejects.toMatchObject({ code: 'unavailable' });
    const withOne = new MemoryClient({ folders: { pick: async () => '/work/atlas' } });
    expect((await withOne.capabilities()).folderPicker).toBe(true);
    expect(await withOne.pickFolder()).toBe('/work/atlas');
  });
});
