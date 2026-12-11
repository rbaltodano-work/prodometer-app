// Compares a linked repository through the dev server (preview-git.mjs, DIFF_PATH), which
// runs Git read-only on the page's behalf: against its upstream, its uncommitted work, its
// branch, or one commit.
//
// The server finds the repository's folder in the saved workspace data, never in the
// request, so a repository linked a moment ago must be saved first: `beforeEach` (the file
// store's flush) runs before every request. Without the dev server there is no reader.

import type { DiffRequest, RepositoryDiff } from '../../domain/types';

export const DIFF_PATH = '/__prodometer/git-diff';
const HEADERS = { 'x-prodometer-store': '1' };

/** What the server says about one repository; the stand-in adds the repository's id. */
export type FolderDiff = Omit<RepositoryDiff, 'repositoryId'>;

export interface DiffReader {
  diff(workspaceId: string, repositoryId: string, request?: DiffRequest): Promise<FolderDiff>;
}

type Fetch = typeof fetch;

/** Fills the fields the server leaves out, for an answer that is only a state and a message. */
export function folderDiff(found: Partial<FolderDiff> & Pick<FolderDiff, 'state' | 'checkedAt'>): FolderDiff {
  return { source: 'upstream', message: null, base: null, baseHash: null, fetchedAt: null, files: [], omittedFiles: 0, unstaged: 0, untracked: 0, commit: null, ...found };
}

/** Opens the reader, or resolves to null when no dev server offers one. */
export async function openDiffReader(
  beforeEach: () => Promise<unknown> = async () => undefined,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
  now: () => number = () => Date.now(),
): Promise<DiffReader | null> {
  try {
    const probe = await fetchImpl(DIFF_PATH, { headers: HEADERS, cache: 'no-store' });
    if (!probe.ok || !(probe.headers.get('Content-Type') ?? '').includes('application/json')) return null;
    if (((await probe.json()) as { available?: unknown }).available !== true) return null;
  } catch {
    return null;
  }

  return {
    async diff(workspaceId, repositoryId, request = { source: 'upstream' }) {
      await beforeEach();
      const params = new URLSearchParams({ workspace: workspaceId, repository: repositoryId, source: request.source });
      if (request.commit) params.set('commit', request.commit);
      if (request.ignoreWhitespace) params.set('ignoreWhitespace', '1');
      let response: Response;
      try {
        response = await fetchImpl(`${DIFF_PATH}?${params}`, { headers: HEADERS, cache: 'no-store' });
      } catch {
        return folderDiff({ source: request.source, state: 'error', checkedAt: now(), message: 'The dev server did not answer. Is it still running?' });
      }
      const found = (await response.json().catch(() => ({}))) as Partial<FolderDiff> & { error?: string };
      if (!response.ok || typeof found.state !== 'string') {
        return folderDiff({ source: request.source, state: 'error', checkedAt: now(), message: found.error ?? `The dev server answered ${response.status}.` });
      }
      return folderDiff({ source: request.source, ...found, state: found.state, checkedAt: found.checkedAt ?? now() });
    },
  };
}
