// `npm run dev:rust`: the browser preview against the real Rust core.
//
// Starts prodometer-dev-server (the core, the MCP endpoint on 7319 and the interface bridge
// on 7320) and the Vite dev server with PRODOMETER_RUST=1, which forwards the page's calls
// to the bridge. Both are run with argument arrays, never a shell string. Ctrl+C stops both.
//
// Plain `npm run dev` needs no Rust at all and keeps using the in-browser stand-in.

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const windows = process.platform === 'win32';
const children = [];

function start(command, args, env = {}) {
  const child = spawn(command, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env }, shell: false });
  children.push(child);
  child.on('exit', (code) => {
    for (const other of children) if (other !== child && other.exitCode === null) other.kill();
    process.exitCode = code ?? 0;
  });
  return child;
}

start('cargo', ['run', '--quiet', '-p', 'prodometer-app', '--bin', 'prodometer-dev-server']);
// npm is a .cmd script on Windows, which needs to be named in full without a shell.
start(windows ? 'npm.cmd' : 'npm', ['run', 'dev', '-w', '@prodometer/desktop'], { PRODOMETER_RUST: '1' });

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => children.forEach((c) => c.kill()));
