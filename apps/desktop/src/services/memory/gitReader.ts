// Reads linked repositories through the dev server (preview-git.mjs), which runs Git
// read-only on the page's behalf. Without the dev server (a static build) there is no
// reader, and the stand-in says Git cannot be read.

import type { RepositoryStatus } from '../../domain/types';

export const GIT_PATH = '/__prodometer/git';
const HEADERS = { 'x-prodometer-store': '1' };

/** What Git says about one folder; the stand-in adds the repository's id. */
export type FolderStatus = Omit<RepositoryStatus, 'repositoryId'>;

export interface GitReader {
  /** The installed Git's version, or null when the computer has no Git. */
  readonly gitVersion: string | null;
  read(path: string): Promise<FolderStatus>;
}

type Fetch = typeof fetch;

/** Fills the fields the server leaves out for a folder it could not read. */
export function folderStatus(found: Partial<FolderStatus> & Pick<FolderStatus, 'state' | 'checkedAt'>): FolderStatus {
  return {
    message: null, root: null, branch: null, headHash: null, upstream: null, changes: null, recentCommits: [], remoteUrl: null, defaultBranch: null,
    ...found,
  };
}

/** Opens the reader, or resolves to null when no dev server offers one. */
export async function openGitReader(fetchImpl: Fetch = (input, init) => fetch(input, init), now: () => number = () => Date.now()): Promise<GitReader | null> {
  let response: Response;
  try {
    response = await fetchImpl(GIT_PATH, { headers: HEADERS, cache: 'no-store' });
  } catch {
    return null;
  }
  if (!response.ok || !(response.headers.get('Content-Type') ?? '').includes('application/json')) return null;
  const body = (await response.json()) as { gitVersion?: unknown };
  if (body.gitVersion !== null && typeof body.gitVersion !== 'string') return null;

  return {
    gitVersion: body.gitVersion,
    async read(path) {
      try {
        const result = await fetchImpl(GIT_PATH, {
          method: 'POST',
          headers: { ...HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({ path }),
          cache: 'no-store',
        });
        const found = (await result.json()) as Partial<FolderStatus> & { error?: string };
        if (!result.ok || typeof found.state !== 'string') {
          return folderStatus({ state: 'error', checkedAt: now(), message: found.error ?? `The dev server answered ${result.status}.` });
        }
        return folderStatus({ ...found, state: found.state, checkedAt: found.checkedAt ?? now() });
      } catch {
        return folderStatus({ state: 'error', checkedAt: now(), message: 'The dev server did not answer. Is it still running?' });
      }
    },
  };
}
