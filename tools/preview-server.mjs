// Read-only static file server for the design preview. Node built-ins only.
// Serves `design/` and `apps/desktop/src/styles/` from the repository on 127.0.0.1.
// Usage: node tools/preview-server.mjs [port]

import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv[2] ?? process.env.PORT ?? 4173);
const allowed = ['design', join('apps', 'desktop', 'src', 'styles')].map((p) => join(root, p) + sep);
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

const server = createServer(async (req, res) => {
  const send = (status, body, type = 'text/plain; charset=utf-8') => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Method not allowed');
  try {
    let pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    if (pathname === '/') pathname = '/design/preview.html';
    // Resolve symlinks, then require the real path to sit inside an allowed folder.
    const file = await realpath(join(root, pathname));
    if (!allowed.some((dir) => file.startsWith(dir)) || !(extname(file) in types)) return send(404, 'Not found');
    send(200, await readFile(file), types[extname(file)]);
  } catch {
    send(404, 'Not found');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Design preview: http://127.0.0.1:${port}/`);
});
