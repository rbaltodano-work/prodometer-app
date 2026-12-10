// @vitest-environment node
// The dev server's folder window: the command it builds, and its request handler with the
// window itself stood in for (a test must not open a real dialog).

import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { chooseFolder, cleanPath, createFolderHandler, folderWindowCommand } from './preview-folder.mjs';

const HEADERS = { host: '127.0.0.1:5174', 'x-prodometer-store': '1' };

async function call(handler, { method = 'POST', body = '', headers = HEADERS } = {}) {
  const req = Readable.from(body ? [Buffer.from(body)] : []);
  Object.assign(req, { method, url: '/', headers });
  const res = { statusCode: 0, body: '', setHeader() {}, end(text) { this.body = text; } };
  await handler(req, res);
  return { status: res.statusCode, json: JSON.parse(res.body) };
}

describe('folderWindowCommand', () => {
  it('runs PowerShell with an argument array and passes the start folder in the environment, not the script', () => {
    const command = folderWindowCommand('win32', 'C:\\work\\atlas');
    expect(command.file).toBe('powershell.exe');
    expect(Array.isArray(command.args)).toBe(true);
    expect(command.env).toEqual({ PRODOMETER_START: 'C:\\work\\atlas' });
    expect(command.args.join(' ')).not.toContain('C:\\work\\atlas');
  });

  it('opens Windows’ own folder window, and the older folder tree only if that fails', () => {
    const script = folderWindowCommand('win32').args.at(-1);
    expect(script).toContain('[Prodometer.FolderWindow]::Choose($owner.Handle, $title, $env:PRODOMETER_START)');
    // The common item dialog (FileOpenDialog) set to pick folders.
    expect(script).toContain('DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7');
    expect(script).toMatch(/PICKFOLDERS = 0x20/);
    expect(script.indexOf('FolderBrowserDialog')).toBeGreaterThan(script.indexOf('} catch {'));
  });

  it('ignores a start folder that is not a full path', () => {
    expect(folderWindowCommand('win32', 'atlas').env).toEqual({ PRODOMETER_START: '' });
  });

  it('has a command for macOS and Linux, and none for other platforms', () => {
    expect(folderWindowCommand('darwin').file).toBe('osascript');
    expect(folderWindowCommand('linux', '/home/me').args).toContain('--filename=/home/me/');
    expect(folderWindowCommand('freebsd')).toBeNull();
  });
});

describe('cleanPath', () => {
  it('drops the line ending and a trailing slash, but keeps a drive root', () => {
    expect(cleanPath('C:\\work\\atlas\r\n')).toBe('C:\\work\\atlas');
    expect(cleanPath('/Users/me/atlas/\n')).toBe('/Users/me/atlas');
    expect(cleanPath('C:\\')).toBe('C:\\');
    expect(cleanPath('/')).toBe('/');
    expect(cleanPath('\r\n')).toBeNull();
  });
});

describe('chooseFolder', () => {
  const runner = (error, stdout) => (_file, _args, _options, done) => done(error, stdout);

  it('resolves to the chosen path, or null when cancelled', async () => {
    expect(await chooseFolder('', { platform: 'win32', run: runner(null, 'C:\\work\\atlas\r\n') })).toBe('C:\\work\\atlas');
    expect(await chooseFolder('', { platform: 'win32', run: runner(null, '') })).toBeNull();
    expect(await chooseFolder('', { platform: 'linux', run: runner(Object.assign(new Error('exit'), { code: 1 }), '') })).toBeNull();
  });

  it('rejects when the program cannot run, and on an unknown platform', async () => {
    await expect(chooseFolder('', { platform: 'linux', run: runner(Object.assign(new Error('x'), { code: 'ENOENT' }), '') })).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(chooseFolder('', { platform: 'freebsd' })).rejects.toMatchObject({ code: 'UNSUPPORTED' });
  });
});

describe('createFolderHandler', () => {
  it('says whether a window is available', async () => {
    expect(await call(createFolderHandler(async () => null, () => true), { method: 'GET' })).toEqual({ status: 200, json: { available: true } });
    expect((await call(createFolderHandler(async () => null, () => false), { method: 'GET' })).json).toEqual({ available: false });
  });

  it('returns the chosen path and passes the start folder on', async () => {
    const starts = [];
    const handler = createFolderHandler(async (start) => (starts.push(start), 'C:\\work\\atlas'));
    expect(await call(handler, { body: JSON.stringify({ start: ' C:\\work ' }) })).toEqual({ status: 200, json: { path: 'C:\\work\\atlas' } });
    expect(starts).toEqual(['C:\\work']);
    expect(await call(handler, { body: '' })).toEqual({ status: 200, json: { path: 'C:\\work\\atlas' } });
  });

  it('refuses a request without the header or from another host, and bad input', async () => {
    const handler = createFolderHandler(async () => 'x');
    expect((await call(handler, { headers: { host: '127.0.0.1:5174' } })).status).toBe(403);
    expect((await call(handler, { headers: { ...HEADERS, host: 'example.invalid' } })).status).toBe(403);
    expect((await call(handler, { body: '{nope' })).status).toBe(400);
    expect((await call(handler, { method: 'PUT' })).status).toBe(405);
  });

  it('allows one window at a time', async () => {
    let release;
    const handler = createFolderHandler(() => new Promise((resolve) => (release = () => resolve('/a'))));
    const first = call(handler, { body: '{}' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect((await call(handler, { body: '{}' })).status).toBe(409);
    release();
    expect((await first).json).toEqual({ path: '/a' });
  });

  it('says when the program is missing', async () => {
    const handler = createFolderHandler(async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); });
    expect((await call(handler, { body: '{}' })).status).toBe(501);
  });
});
