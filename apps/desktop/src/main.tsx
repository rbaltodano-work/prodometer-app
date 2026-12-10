import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { ClientProvider } from './app/client';
import { applyTheme, readTheme } from './app/theme';
import { MemoryClient } from './services/memory/memoryClient';
import { loadSample } from './services/memory/sample';
// Inter is bundled with the app (SIL Open Font License); nothing is fetched at run time.
import '@fontsource-variable/inter';
import './styles/tokens.css';
import './styles/base.css';
import './styles/app.css';

// This entry point wires the interface to the in-browser stand-in. The desktop build
// will have its own entry point that supplies a client backed by the Rust core; nothing
// below the ClientProvider knows which one it is talking to.

applyTheme(readTheme());

const clock = { offset: 0 };
const client = new MemoryClient({ store: window.localStorage, now: () => Date.now() - clock.offset });
const queryClient = new QueryClient({
  defaultOptions: {
    // Refetch every minute so that "last reported" times and stale sessions stay true
    // while the window is left open.
    queries: { retry: false, staleTime: 0, refetchInterval: 60_000, refetchOnWindowFocus: true },
  },
});

const root = document.getElementById('root');
if (!root) throw new Error('The page has no #root element.');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ClientProvider client={client} loadSample={() => loadSample(client, { setOffset: (millis) => void (clock.offset = millis) })}>
        <App />
      </ClientProvider>
    </QueryClientProvider>
  </StrictMode>,
);
