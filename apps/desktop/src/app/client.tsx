// How components reach the backend.
//
// `useLoad` reads, `useAct` changes. After every successful change all cached reads are
// refetched. The data set is local and small, so correctness is worth more than avoiding
// a few refetches: no screen can keep showing something the change made untrue.

import { keepPreviousData, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { ProdometerError, type ProdometerClient } from '../services/client';

const ClientContext = createContext<ProdometerClient | null>(null);

export function ClientProvider({ client, children }: { client: ProdometerClient; children: ReactNode }) {
  return <ClientContext.Provider value={client}>{children}</ClientContext.Provider>;
}

export function useClient(): ProdometerClient {
  const client = useContext(ClientContext);
  if (!client) throw new Error('No ProdometerClient was provided.');
  return client;
}

/**
 * Reads through the client. With `keepPrevious`, a change of key keeps showing the last
 * result until the new one arrives, as search results do while the person types.
 */
export function useLoad<T>(key: readonly unknown[], load: (client: ProdometerClient) => Promise<T>, options?: { enabled?: boolean; keepPrevious?: boolean }): UseQueryResult<T, ProdometerError> {
  const client = useClient();
  return useQuery<T, ProdometerError>({
    queryKey: key,
    queryFn: () => load(client),
    enabled: options?.enabled ?? true,
    ...(options?.keepPrevious ? { placeholderData: keepPreviousData } : {}),
  });
}

export function toProdometerError(error: unknown): ProdometerError {
  if (error instanceof ProdometerError) return error;
  return new ProdometerError('unavailable', error instanceof Error ? error.message : 'Something went wrong.');
}

export interface Act {
  /** Runs a change. Resolves to `true` when it succeeded; a refusal is kept in `error`. */
  run<T>(change: (client: ProdometerClient) => Promise<T>, onDone?: (result: T) => void): Promise<boolean>;
  error: ProdometerError | null;
  busy: boolean;
  clearError(): void;
}

export function useAct(): Act {
  const client = useClient();
  const queryClient = useQueryClient();
  const [error, setError] = useState<ProdometerError | null>(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async <T,>(change: (client: ProdometerClient) => Promise<T>, onDone?: (result: T) => void): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        const result = await change(client);
        await queryClient.invalidateQueries();
        onDone?.(result);
        return true;
      } catch (caught) {
        setError(toProdometerError(caught));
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
