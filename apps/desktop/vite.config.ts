import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { previewGit } from './preview-git.mjs';
import { previewStore } from './preview-store.mjs';
import { previewDocuments } from './preview-documents.mjs';
import { previewFolder } from './preview-folder.mjs';

// The type definitions for Node are not installed; the config only needs the environment.
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

export default defineConfig({
  // previewStore saves the browser preview's data as files while the dev server runs;
  // previewDocuments reads and writes the Markdown files in linked repositories;
  // previewGit reads linked repositories with Git, read-only;
  // previewFolder shows the computer's folder window so a folder can be chosen, not typed.
  plugins: [react(), previewStore(), previewDocuments(), previewGit(), previewFolder()],
  // Relative asset paths so the build also loads from Tauri's custom protocol.
  base: './',
  // 5174, not Vite's default 5173: the easement map uses 5173 on this machine (2026-12-10).
  // With PRODOMETER_RUST=1 (`npm run dev:rust`), the page talks to the Rust core through
  // prodometer-dev-server's bridge instead of the in-browser stand-in.
  server: {
    port: 5174,
    strictPort: true,
    proxy: env.PRODOMETER_RUST === '1' ? { '/__prodometer/rpc': `http://127.0.0.1:${env.PRODOMETER_BRIDGE_PORT ?? '7320'}` } : undefined,
  },
  build: { target: 'es2023', sourcemap: true },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'preview-store.test.mjs', 'preview-git.test.mjs', 'preview-git-diff.test.mjs','preview-documents.test.mjs', 'preview-folder.test.mjs', 'markdown-outline.test.mjs'],
    restoreMocks: true,
  },
});
