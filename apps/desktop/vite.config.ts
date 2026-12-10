import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { previewGit } from './preview-git.mjs';
import { previewStore } from './preview-store.mjs';
import { previewDocuments } from './preview-documents.mjs';
import { previewFolder } from './preview-folder.mjs';

export default defineConfig({
  // previewStore saves the browser preview's data as files while the dev server runs;
  // previewDocuments reads and writes the Markdown files in linked repositories;
  // previewGit reads linked repositories with Git, read-only;
  // previewFolder shows the computer's folder window so a folder can be chosen, not typed.
  plugins: [react(), previewStore(), previewDocuments(), previewGit(), previewFolder()],
  // Relative asset paths so the build also loads from Tauri's custom protocol.
  base: './',
  // 5174, not Vite's default 5173: the easement map uses 5173 on this machine (2026-12-10).
  server: { port: 5174, strictPort: true },
  build: { target: 'es2023', sourcemap: true },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'preview-store.test.mjs', 'preview-git.test.mjs', 'preview-git-diff.test.mjs','preview-documents.test.mjs', 'preview-folder.test.mjs', 'markdown-outline.test.mjs'],
    restoreMocks: true,
  },
});
