import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { SaveProblem } from './app/SaveProblem';
import { ClientProvider } from './app/client';
import { moveLegacyKeys } from './app/legacyKeys';
import { applyThemes, readThemes } from './app/theme';
import { restoreSidebar } from './app/sidebarWidth';
import { MemoryClient } from './services/memory/memoryClient';
import { importFromLocalStorage, openFileStore } from './services/memory/fileStore';
import { openGitReader } from './services/memory/gitReader';
import { openDocumentFiles } from './services/memory/documentFiles';
import { openDiffReader } from './services/memory/diffReader';
import { openFolderPicker } from './services/memory/folderPicker';
import { startLayoutMotion } from './ui/layoutMotion';
import type { ProdometerClient } from './services/client';
import { bridgeTransport, createRpcClient, openLinksInBrowser, tauriTransport, watchChanges } from './services/rpc/rpcClient';
// Inter is bundled with the app (SIL Open Font License); nothing is fetched at run time.
import '@fontsource-variable/inter';
import './styles/tokens.css';
import './styles/base.css';
import './styles/app.css';

// This entry point picks the backend, then renders. Nothing below the ClientProvider knows
// which one it is talking to.
//
//   * Inside the desktop app, the Rust core through the shell's IPC.
//   * In the browser with `npm run dev:rust`, the Rust core through the development bridge.
//   * Otherwise (plain `npm run dev`, which needs no Rust), the in-browser stand-in. Its
//     data is saved as files on this computer when the dev server offers that
//     (preview-store.mjs), and otherwise in this browser's local storage. Linked
//     repositories are read with Git through the dev server too (preview-git.mjs), when it
//     runs, and their Markdown files are read and written through it
//     (preview-documents.mjs), and the folder window that fills in a repository's folder is
//     shown by it too (preview-folder.mjs).

moveLegacyKeys(window.localStorage);
applyThemes(readThemes());
// The sidebar's remembered width, in place before the first paint and without easing to it.
restoreSidebar();

type SubscribeToSaveProblems = ComponentProps<typeof SaveProblem>['subscribe'];

async function standIn(): Promise<{ client: ProdometerClient; subscribe: SubscribeToSaveProblems }> {
  const files = await openFileStore();
  if (files) {
    await importFromLocalStorage(files, window.localStorage);
    window.addEventListener('beforeunload', (event) => {
      if (files.hasUnsaved()) event.preventDefault();
    });
  }
  const git = await openGitReader();
  // Repository documents need the file store: the dev server finds a repository's folder in
  // the saved workspace data, so everything is saved before each request.
  const documents = files ? await openDocumentFiles(() => files.flush()) : null;
  const folders = await openFolderPicker();
  // The diff, like documents, finds the repository's folder in the saved data.
  const diffs = files ? await openDiffReader(() => files.flush()) : null;
  const client = new MemoryClient({ store: files ?? window.localStorage, dataLocation: files?.location ?? null, git, documents, folders, diffs });
  return { client, subscribe: files ? files.onProblem : () => () => undefined };
}

const core = tauriTransport() ?? (await bridgeTransport());
openLinksInBrowser();
const { client, subscribe: subscribeToSaveProblems } = core
  ? { client: createRpcClient(core), subscribe: (() => () => undefined) as SubscribeToSaveProblems }
  : await standIn();
const queryClient = new QueryClient({
  defaultOptions: {
    // Refetch every minute so that "last reported" times and stale sessions stay true
    // while the window is left open.
    queries: { retry: false, staleTime: 0, refetchInterval: 60_000, refetchOnWindowFocus: true },
  },
});

// An agent's change, made through MCP, reaches the screens at once.
if (core) watchChanges(core, () => void queryClient.invalidateQueries());

const root = document.getElementById('root');
if (!root) throw new Error('The page has no #root element.');

// Whatever changes the layout, things glide to their new places (ui/layoutMotion.ts).
// Started on the body so that dialogs and anything else outside #root are included.
startLayoutMotion(document.body);

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ClientProvider client={client}>
        <App />
        <SaveProblem subscribe={subscribeToSaveProblems} />
      </ClientProvider>
    </QueryClientProvider>
  </StrictMode>,
);
