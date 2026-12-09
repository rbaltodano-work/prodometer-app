// How components reach the backend.
//
// `useLoad` reads, `useAct` changes. After every successful change all cached reads are
// refetched. The data set is local and small, so correctness is worth more than avoiding
// a few refetches: no screen can keep showing something the change made untrue.

import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { HoustonError, type HoustonClient } from '../services/client';

const ClientContext = createContext<HoustonClient | null>(null);
const SampleContext = createContext<(() => Promise<unknown>) | null>(null);

/**
 * `loadSample` is supplied only by a backend that can build a sample workspace (the
 * browser stand-in). Screens offer the sample when it is present and say nothing otherwise.
 */
export function ClientProvider({ client, loadSample, children }: { client: HoustonClient; loadSample?: () => Promise<unknown>; children: ReactNode }) {
  return (
    <ClientContext.Provider value={client}>
      <SampleContext.Provider value={loadSample ?? null}>{children}</SampleContext.Provider>
    </ClientContext.Provider>
  );
}

export function useSampleLoader(): (() => Promise<unknown>) | null {
  return useContext(SampleContext);
}

export function useClient(): HoustonClient {
  const client = useContext(ClientContext);
  if (!client) throw new Error('No HoustonClient was provided.');
  return client;
}

export function useLoad<T>(key: readonly unknown[], load: (client: HoustonClient) => Promise<T>, options?: { enabled?: boolean }): UseQueryResult<T, HoustonError> {
  const client = useClient();
  return useQuery<T, HoustonError>({ queryKey: key, queryFn: () => load(client), enabled: options?.enabled ?? true });
}

export function toHoustonError(error: unknown): HoustonError {
  if (error instanceof HoustonError) return error;
  return new HoustonError('unavailable', error instanceof Error ? error.message : 'Something went wrong.');
}

export interface Act {
  /** Runs a change. Resolves to `true` when it succeeded; a refusal is kept in `error`. */
  run<T>(change: (client: HoustonClient) => Promise<T>, onDone?: (result: T) => void): Promise<boolean>;
  error: HoustonError | null;
  busy: boolean;
  clearError(): void;
}

export function useAct(): Act {
  const client = useClient();
  const queryClient = useQueryClient();
  const [error, setError] = useState<HoustonError | null>(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async <T,>(change: (client: HoustonClient) => Promise<T>, onDone?: (result: T) => void): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        const result = await change(client);
        await queryClient.invalidateQueries();
        onDone?.(result);
        return true;
      } catch (caught) {
        setError(toHoustonError(caught));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [client, queryClient],
  );

  const clearError = useCallback(() => setError(null), []);
  return { run, error, busy, clearError };
}
